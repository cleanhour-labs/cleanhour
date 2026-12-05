// Governed ENS admin for the agent fleet (Bloxchain BasicAccounts on Sepolia).
// Two layers: ENS decides WHICH records an Account may write (per-key setter roles, root SET_DATA);
// Bloxchain decides HOW (Routine: owner-signed, broadcast, executes at once; Sensitive: owner request,
// 1-day time lock, or a second wallet's meta-approval at once). Spike: scratch/bloxchain-spike.md.
// Spike gotchas applied: explicit outer gas + high inner gasLimit (estimation starves the inner call),
// waitForTransactionAndAssertInner after every guarded call, CREATE_ROLE then ADD_FUNCTION_TO_ROLE,
// the meta-approver needs grants on the execution selector AND the approve handler, reads via resolve().
import fs from "node:fs";
import path from "node:path";
import { encodeAbiParameters, encodeFunctionData, keccak256, parseEther, toFunctionSelector, toHex, type Abi, type Hex, type PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import {
  BasicFactory,
  EngineBlox,
  GuardConfigActionType,
  GuardController,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  MetaTransactionSigner,
  RoleConfigActionType,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES,
  RuntimeRBAC,
  TxAction,
  basicFactorySendGasLimit,
  encodeAddFunctionToRole,
  encodeAddWallet,
  encodeCreateRole,
  getOfficialAddress,
  getOfficialBasicMint,
  guardConfigBatchExecutionParams,
  readInnerOutcomes,
  resolveHandlerForSelectors,
  resolveOfficialNetwork,
  roleConfigBatchExecutionParams,
  txIdFromReceipt,
} from "@bloxchain/sdk";
import { ROOT, persistEnv } from "@cleanhour/hedera";
import { ABI, RES, SUBNAMES, etherscanTx, fullName, hexKey, loadEns, owner, publicClient, walletFor, type EnsState, type Subname } from "./config.ts";
import { dnsEncode } from "./encode.ts";

type Log = (s: string) => void;
const pc = publicClient();

// ---- which records are which ----
/** Text records that carry payment or Hedera identity: only the Sensitive Account (held + 2nd wallet) writes them. */
export const SENSITIVE_TEXT = ["hedera-account", "uaid", "usd-token"] as const; // uaid embeds the Hedera account id
/** Written by each plant's meter key (unchanged by governance). */
export const METER_TEXT = ["meter-topic", "last-reading"] as const;
/** A routine key the demo writes; not part of the agents' own records. */
export const ENDPOINT_KEY = "agent-endpoint[web]";

export type RecordClass = "routine" | "sensitive" | "meter";
/** Text keys by class. Every data record (payment-preference, ENSIP-28 account and proof) is sensitive. */
export function classifyText(key: string): RecordClass {
  if ((SENSITIVE_TEXT as readonly string[]).includes(key)) return "sensitive";
  if ((METER_TEXT as readonly string[]).includes(key)) return "meter";
  return "routine";
}

// ---- wallets (Sepolia only; never printed) ----
export type GovRole = "OWNER" | "BROADCASTER" | "APPROVER" | "RECOVERY";
const govEnv = (r: GovRole) => `SEPOLIA_GOV_${r}_KEY`;
export function govWallet(r: GovRole, create = false): PrivateKeyAccount {
  const env = govEnv(r);
  if (!process.env[env]?.trim()) {
    if (!create) throw new Error(`${env} missing from .env (run pnpm gov:setup)`);
    persistEnv(env, generatePrivateKey());
  }
  return privateKeyToAccount(hexKey(process.env[env]!));
}

// ---- state: public addresses and tx hashes only ----
export type Kind = "routine" | "sensitive";
interface AccountState {
  address?: Hex;
  mintTx?: string;
}
export interface GovState {
  routine: AccountState;
  sensitive: AccountState;
  approverRole?: Hex;
  pending?: { txId: string; sub: string; keys: string[]; requestTx: string; at: string }[];
  links?: Record<string, string>; // demo and switch evidence: label -> etherscan link
  revoked?: Record<string, string>;
}
const stateFile = path.join(ROOT, "state", "governance-sepolia.json");
export const loadGov = (): GovState => (fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { routine: {}, sensitive: {} });
export const saveGov = (s: GovState) => fs.writeFileSync(stateFile, `${JSON.stringify(s, null, 2)}\n`);

// ---- selectors and policy ----
const SIG = { setText: "setText(bytes,string,string)", setData: "setData(bytes,string,bytes)", multicall: "multicall(bytes[])" } as const;
const SEL = { setText: toFunctionSelector(SIG.setText), setData: toFunctionSelector(SIG.setData), multicall: toFunctionSelector(SIG.multicall) };
const OP = { setText: "ENS_SET_TEXT", setData: "ENS_SET_DATA", multicall: "ENS_MULTICALL" } as const;
const opType = (fn: keyof typeof OP) => keccak256(toHex(OP[fn]));

const POLICY = {
  routine: { fns: ["setText", "multicall"] as const, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
  sensitive: {
    fns: ["setText", "setData", "multicall"] as const,
    actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.SIGN_META_APPROVE, TxAction.EXECUTE_META_APPROVE],
  },
};
const APPROVER_ROLE_NAME = "ENS_SENSITIVE_APPROVER";
const bits = (...a: number[]) => a.reduce((x, y) => x | (1 << y), 0);

// Gas: estimation sizes the OUTER call so the caught inner call starves (spike gotcha 1). Set both.
const CONFIG_GAS = { inner: 60_000_000n, outer: 90_000_000n };
const CALL_GAS = { inner: 5_000_000n, outer: 15_000_000n };

const network = resolveOfficialNetwork(official as never, sepolia.id);
const defs = {
  guard: getOfficialAddress(network, "GuardControllerDefinitions") as Hex,
  rbac: getOfficialAddress(network, "RuntimeRBACDefinitions") as Hex,
};
export const officialFactory = () => getOfficialBasicMint(network).factory as Hex;

const resolvers = (ens: EnsState) => SUBNAMES.map((s) => ens.subnames[s]!.resolver! as Hex);

function clients(account: Hex) {
  const o = govWallet("OWNER");
  const b = govWallet("BROADCASTER");
  return {
    gcOwner: new GuardController(pc as never, walletFor(o) as never, account, sepolia),
    gcB: new GuardController(pc as never, walletFor(b) as never, account, sepolia),
    rbacB: new RuntimeRBAC(pc as never, walletFor(b) as never, account, sepolia),
    signer: (w: PrivateKeyAccount) => new MetaTransactionSigner(pc as never, walletFor(w) as never, account, sepolia),
    o,
    b,
  };
}

async function confirm(label: string, hash: Hex, account: Hex | null, log: Log) {
  const rc = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`${label} reverted: ${etherscanTx(hash)}`);
  if (account) {
    const failed = readInnerOutcomes(rc as never, { address: account }).filter((o) => o.statusName === "FAILED");
    if (failed.length) throw new Error(`${label}: mined, but the guarded work FAILED (${failed[0].failure?.message ?? "no revert data: inner gas?"}) ${etherscanTx(hash)}`);
  }
  log(`  ${label}: gas ${rc.gasUsed} ${etherscanTx(hash)}`);
  return rc;
}

// ---- setup ----
export async function ensureWallets(log: Log) {
  const funder = owner();
  for (const r of ["OWNER", "BROADCASTER", "APPROVER", "RECOVERY"] as GovRole[]) govWallet(r, true);
  for (const r of ["OWNER", "BROADCASTER", "APPROVER"] as GovRole[]) {
    const w = govWallet(r);
    if ((await pc.getBalance({ address: w.address })) >= parseEther("0.002")) continue;
    const hash = await walletFor(funder).sendTransaction({ to: w.address, value: parseEther("0.004") });
    await confirm(`fund ${r.toLowerCase()} ${w.address}`, hash, null, log);
  }
}

export async function ensureAccount(gov: GovState, kind: Kind, log: Log): Promise<Hex> {
  const a = gov[kind];
  if (a.address) return a.address;
  const o = govWallet("OWNER");
  const factory = new BasicFactory(pc as never, walletFor(o) as never, officialFactory(), sepolia, basicFactorySendGasLimit(network));
  const r = await factory.cloneBlox(
    { initialOwner: o.address, broadcaster: govWallet("BROADCASTER").address, recovery: govWallet("RECOVERY").address, timeLockPeriodSec: 86_400n },
    { from: o.address },
  );
  const rc = await r.wait();
  a.address = factory.cloneAddressFromReceipt(rc) as Hex;
  a.mintTx = rc.transactionHash;
  saveGov(gov);
  log(`  minted ${kind} Account ${a.address}: gas ${rc.gasUsed} ${etherscanTx(rc.transactionHash)}`);
  return a.address;
}

const regData = (fn: keyof typeof SIG, actions: number[]) =>
  encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "uint8[]" }], [SIG[fn], OP[fn], actions]);
const wlData = (sel: Hex, target: Hex) => encodeAbiParameters([{ type: "bytes4" }, { type: "address" }], [sel, target]);

async function guardBatch(account: Hex, label: string, actions: { actionType: number; data: Hex }[], log: Log) {
  const { gcOwner, gcB, signer, o, b } = clients(account);
  const params = guardConfigBatchExecutionParams(pc as never, defs.guard, actions as never);
  const mp = await gcOwner.createMetaTxParams(account, GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, o.address);
  const unsigned = await gcOwner.generateUnsignedMetaTransactionForNew(o.address, account, 0n, CONFIG_GAS.inner, GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH, GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, params, mp);
  const signed = await signer(o).signMetaTransactionWithWallet(unsigned);
  const r = await gcB.guardConfigBatchRequestAndApprove(signed, { from: b.address, gas: CONFIG_GAS.outer });
  return confirm(label, r.hash as Hex, account, log);
}

async function rbacBatch(account: Hex, label: string, actions: { actionType: number; data: Hex }[], log: Log) {
  const { gcOwner, rbacB, signer, o, b } = clients(account);
  const params = roleConfigBatchExecutionParams(pc as never, defs.rbac, actions as never);
  const mp = await gcOwner.createMetaTxParams(account, RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, o.address);
  const unsigned = await gcOwner.generateUnsignedMetaTransactionForNew(o.address, account, 0n, CONFIG_GAS.inner, RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH, RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, params, mp);
  const signed = await signer(o).signMetaTransactionWithWallet(unsigned);
  const r = await rbacB.roleConfigBatchRequestAndApprove(signed, { from: b.address, gas: CONFIG_GAS.outer });
  return confirm(label, r.hash as Hex, account, log);
}

/** Register the policy's functions and allow-list them on every agent resolver. Reads first; sends only what is missing. */
export async function ensureGuard(gov: GovState, kind: Kind, log: Log) {
  const account = gov[kind].address!;
  const { gcOwner, o } = clients(account);
  const ens = loadEns("main");
  const pol = POLICY[kind];
  const missingFns: (keyof typeof SIG)[] = [];
  for (const fn of pol.fns) {
    const has = await gcOwner.getFunctionSchema(SEL[fn]).then(() => true).catch(() => false);
    if (!has) missingFns.push(fn);
  }
  if (missingFns.length) {
    await guardBatch(account, `${kind}: register ${missingFns.join(", ")}`, missingFns.map((fn) => ({ actionType: GuardConfigActionType.REGISTER_FUNCTION, data: regData(fn, pol.actions) })), log);
  }
  const wl: { actionType: number; data: Hex }[] = [];
  for (const fn of pol.fns) {
    const have = new Set((await gcOwner.getFunctionWhitelistTargets(SEL[fn], o.address)).map((x) => x.toLowerCase()));
    for (const r of resolvers(ens)) if (!have.has(r.toLowerCase())) wl.push({ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: wlData(SEL[fn], r) });
  }
  for (let i = 0; i < wl.length; i += 6) await guardBatch(account, `${kind}: allow-list ${wl.slice(i, i + 6).length} resolver targets`, wl.slice(i, i + 6), log);
  if (!missingFns.length && !wl.length) log(`  ${kind}: guard already configured`);
}

/** Role grants: OWNER signs/requests, BROADCASTER executes, and (Sensitive) the APPROVER role meta-approves. */
export async function ensureRbac(gov: GovState, kind: Kind, log: Log) {
  const account = gov[kind].address!;
  const { gcOwner, o } = clients(account);
  const pol = POLICY[kind];
  const held = async (role: Hex) => new Set(((await gcOwner.getActiveRolePermissions(role, o.address).catch(() => [])) as { functionSelector: string }[]).map((p) => p.functionSelector.toLowerCase()));
  const grant = (role: Hex, sel: Hex, bitmap: number, handlers?: Hex[]) => ({
    actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
    data: encodeAddFunctionToRole(pc as never, defs.rbac, role, { functionSelector: sel, grantedActionsBitmap: bitmap, ...(handlers ? { handlerForSelectors: handlers } : {}) } as never),
  });
  const actions: { actionType: number; data: Hex }[] = [];
  const ownerHas = await held(EngineBlox.OWNER_ROLE as Hex);
  const bHas = await held(EngineBlox.BROADCASTER_ROLE as Hex);
  for (const fn of pol.fns) {
    const sel = SEL[fn];
    if (kind === "routine") {
      if (!ownerHas.has(sel)) actions.push(grant(EngineBlox.OWNER_ROLE as Hex, sel, bits(TxAction.SIGN_META_REQUEST_AND_APPROVE)));
      if (!bHas.has(sel)) actions.push(grant(EngineBlox.BROADCASTER_ROLE as Hex, sel, bits(TxAction.EXECUTE_META_REQUEST_AND_APPROVE)));
    } else {
      if (!ownerHas.has(sel)) actions.push(grant(EngineBlox.OWNER_ROLE as Hex, sel, bits(TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE)));
      if (!bHas.has(sel)) actions.push(grant(EngineBlox.BROADCASTER_ROLE as Hex, sel, bits(TxAction.EXECUTE_META_APPROVE)));
    }
  }
  if (kind === "sensitive") {
    const role = keccak256(toHex(APPROVER_ROLE_NAME));
    const approver = govWallet("APPROVER").address;
    const roles = ((await gcOwner.getSupportedRoles(o.address).catch(() => [])) as string[]).map((x) => x.toLowerCase());
    if (!roles.includes(role.toLowerCase())) {
      actions.push({ actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(pc as never, defs.rbac, APPROVER_ROLE_NAME, 2n) });
      actions.push({ actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(pc as never, defs.rbac, role, approver) });
    }
    const aHas = roles.includes(role.toLowerCase()) ? await held(role) : new Set<string>();
    for (const fn of pol.fns) if (!aHas.has(SEL[fn])) actions.push(grant(role, SEL[fn], bits(TxAction.SIGN_META_APPROVE)));
    const handler = GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex;
    if (!aHas.has(handler.toLowerCase())) actions.push(grant(role, handler, bits(TxAction.SIGN_META_APPROVE), await resolveHandlerForSelectors(gcOwner as never, handler)));
    gov.approverRole = role;
    saveGov(gov);
  }
  if (actions.length) await rbacBatch(account, `${kind}: ${actions.length} role actions`, actions, log);
  else log(`  ${kind}: roles already configured`);
}

// ---- ENS grants (the EOA, which holds admin on every resolver, grants; it keeps that admin) ----
const probe = (account: Hex, resolver: Hex, fn: "setText" | "setData", name: string, key: string) =>
  pc
    .simulateContract({ account, address: resolver, abi: ABI.Resolver as Abi, functionName: fn, args: [dnsEncode(name), key, fn === "setText" ? "probe" : "0x01"] })
    .then(() => true)
    .catch(() => false);
const setterBlob = (name: string, key: string) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, ""] });

/** Routine keys a name carries today, plus the demo endpoint key. */
export async function routineKeys(sub: Subname, name: string): Promise<string[]> {
  const { desiredRecords } = await import("./records.ts");
  const keys = Object.keys((await desiredRecords(sub, name)).text).filter((k) => classifyText(k) === "routine");
  return [...new Set([...keys, ENDPOINT_KEY])];
}

export async function ensureEnsGrants(gov: GovState, log: Log) {
  const ens = loadEns("main");
  const me = owner();
  const routine = gov.routine.address!;
  const sensitive = gov.sensitive.address!;
  for (const sub of SUBNAMES) {
    const name = fullName(ens, sub);
    const resolver = ens.subnames[sub]!.resolver! as Hex;
    const calls: Hex[] = [];
    const what: string[] = [];
    for (const key of await routineKeys(sub, name))
      if (!(await probe(routine, resolver, "setText", name, key))) {
        calls.push(encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "grantSetterRoles", args: [setterBlob(name, key), routine] }));
        what.push(`routine:${key}`);
      }
    for (const key of SENSITIVE_TEXT)
      if (!(await probe(sensitive, resolver, "setText", name, key))) {
        calls.push(encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "grantSetterRoles", args: [setterBlob(name, key), sensitive] }));
        what.push(`sensitive:${key}`);
      }
    if (!(await probe(sensitive, resolver, "setData", name, "payment-preference"))) {
      calls.push(encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "grantRootRoles", args: [RES.SET_DATA, sensitive] }));
      what.push("sensitive:SET_DATA(all data records)");
    }
    if (!calls.length) {
      log(`  ${name}: ENS grants in place`);
      continue;
    }
    const { request } = await pc.simulateContract({ account: me, address: resolver, abi: ABI.Resolver as Abi, functionName: "multicall", args: [calls] });
    const hash = await walletFor(me).writeContract(request);
    await confirm(`${name}: grant ${what.join(", ")}`, hash, null, log);
    (gov.links ??= {})[`ENS grants ${name}`] = etherscanTx(hash);
    saveGov(gov);
  }
}

/** End-to-end check, read-only: each Account may write exactly its class of records on every name. */
export async function verifyGovernance(gov: GovState, log: Log): Promise<boolean> {
  const ens = loadEns("main");
  let ok = true;
  const expect = (cond: boolean, msg: string) => {
    if (!cond) ok = false;
    if (!cond) log(`  FAIL ${msg}`);
  };
  for (const sub of SUBNAMES) {
    const name = fullName(ens, sub);
    const r = ens.subnames[sub]!.resolver! as Hex;
    expect(await probe(gov.routine.address!, r, "setText", name, ENDPOINT_KEY), `${name}: Routine may write ${ENDPOINT_KEY}`);
    expect(!(await probe(gov.routine.address!, r, "setText", name, "hedera-account")), `${name}: Routine must NOT write hedera-account`);
    expect(!(await probe(gov.routine.address!, r, "setData", name, "payment-preference")), `${name}: Routine must NOT write payment-preference`);
    expect(await probe(gov.sensitive.address!, r, "setText", name, "hedera-account"), `${name}: Sensitive may write hedera-account`);
    expect(await probe(gov.sensitive.address!, r, "setData", name, "payment-preference"), `${name}: Sensitive may write payment-preference`);
    expect(!(await probe(gov.sensitive.address!, r, "setText", name, ENDPOINT_KEY)), `${name}: Sensitive must NOT write routine keys`);
  }
  for (const kind of ["routine", "sensitive"] as Kind[]) {
    const { gcOwner, o } = clients(gov[kind].address!);
    for (const fn of POLICY[kind].fns) {
      const targets = (await gcOwner.getFunctionWhitelistTargets(SEL[fn], o.address)).map((x) => x.toLowerCase());
      expect(resolvers(ens).every((x) => targets.includes(x.toLowerCase())), `${kind}: ${fn} allow-listed on all ${SUBNAMES.length} resolvers`);
    }
  }
  const routineHasData = await clients(gov.routine.address!).gcOwner.getFunctionSchema(SEL.setData).then(() => true).catch(() => false);
  expect(!routineHasData, "routine: setData is NOT registered (a payment record cannot even be requested)");
  log(ok ? "  verify: all checks passed" : "  verify: FAILED");
  return ok;
}

// ---- operations ----
const setTextCall = (name: string, key: string, value: string) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, value] });
const setDataCall = (name: string, key: string, value: Hex) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setData", args: [dnsEncode(name), key, value] });
export const recordCalls = { setText: setTextCall, setData: setDataCall };

/** One call or a resolver multicall, as (selector, params-without-selector, operation type). */
function packCalls(calls: Hex[]): { sel: Hex; params: Hex; op: Hex } {
  if (calls.length === 1) {
    const sel = calls[0].slice(0, 10) as Hex;
    const fn = sel === SEL.setText ? "setText" : sel === SEL.setData ? "setData" : null;
    if (!fn) throw new Error(`unexpected selector ${sel}`);
    return { sel, params: `0x${calls[0].slice(10)}` as Hex, op: opType(fn) };
  }
  const mc = encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "multicall", args: [calls] });
  return { sel: SEL.multicall, params: `0x${mc.slice(10)}` as Hex, op: opType("multicall") };
}

/** Routine: owner signs request-and-approve, broadcaster sends; it executes at once. */
export async function routineWrite(gov: GovState, sub: Subname, calls: Hex[], label: string, log: Log, opts: { expectRevert?: boolean } = {}) {
  const account = gov.routine.address!;
  const ens = loadEns("main");
  const resolver = ens.subnames[sub]!.resolver! as Hex;
  const { gcOwner, gcB, signer, o, b } = clients(account);
  const { sel, params, op } = packCalls(calls);
  const mp = await gcOwner.createMetaTxParams(account, GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, o.address);
  const unsigned = await gcOwner.generateUnsignedMetaTransactionForNew(o.address, resolver, 0n, CALL_GAS.inner, op, sel, params, mp);
  const signed = await signer(o).signMetaTransactionWithWallet(unsigned);
  if (opts.expectRevert) {
    // Broadcast without simulation so the policy revert lands on chain (red on Etherscan).
    const r = await gcB.requestAndApproveExecution(signed, { from: b.address, gas: CALL_GAS.outer, simulationMode: "skip" }).catch((e: { hash?: Hex; cause?: { hash?: Hex } }) => ({ hash: e?.hash ?? e?.cause?.hash }));
    if (!r.hash) throw new Error(`${label}: no transaction was sent`);
    const rc = await pc.waitForTransactionReceipt({ hash: r.hash as Hex, timeout: 180_000 });
    log(`  ${label}: ${rc.status === "reverted" ? "REVERTED on chain (as intended)" : "!! NOT reverted"} gas ${rc.gasUsed} ${etherscanTx(r.hash)}`);
    return { hash: r.hash as Hex, reverted: rc.status === "reverted" };
  }
  const r = await gcB.requestAndApproveExecution(signed, { from: b.address, gas: CALL_GAS.outer });
  await confirm(label, r.hash as Hex, account, log);
  return { hash: r.hash as Hex, reverted: false };
}

/** Sensitive: the owner requests; it waits out the 1-day lock unless the approver meta-approves. Returns the ledger txId. */
export async function sensitiveRequest(gov: GovState, sub: Subname, calls: Hex[], keys: string[], label: string, log: Log) {
  const account = gov.sensitive.address!;
  const ens = loadEns("main");
  const resolver = ens.subnames[sub]!.resolver! as Hex;
  const { gcOwner, o } = clients(account);
  const { sel, params, op } = packCalls(calls);
  const r = await gcOwner.executeWithTimeLock(resolver, 0n, sel, params, CALL_GAS.inner, op, { from: o.address, gas: CALL_GAS.outer });
  const rc = await confirm(label, r.hash as Hex, null, log);
  const txId = txIdFromReceipt(rc as never, { address: account })!.toString();
  const rec = await gcOwner.getTransaction(BigInt(txId), o.address);
  log(`    held as Bloxchain tx ${txId}, releases ${new Date(Number(rec.releaseTime) * 1000).toISOString()} unless the second wallet approves`);
  (gov.pending ??= []).push({ txId, sub, keys, requestTx: etherscanTx(r.hash as Hex), at: new Date().toISOString() });
  saveGov(gov);
  return txId;
}

/** The second wallet signs a meta-approval; the broadcaster submits it; the held write executes now. */
export async function approveHeld(gov: GovState, txId: string, log: Log) {
  const account = gov.sensitive.address!;
  const { gcB, signer, b } = clients(account);
  const approver = govWallet("APPROVER");
  const gcA = new GuardController(pc as never, walletFor(approver) as never, account, sepolia);
  const handler = GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex;
  const mp = await gcA.createMetaTxParams(account, handler, TxAction.SIGN_META_APPROVE, 3600n, 0n, approver.address);
  const unsigned = await gcA.generateUnsignedMetaTransactionForExisting(BigInt(txId), mp);
  const signed = await signer(approver).signMetaTransactionWithWallet(unsigned);
  const r = await gcB.approveTimeLockExecutionWithMetaTx(signed, { from: b.address, gas: CALL_GAS.outer });
  await confirm(`approve held tx ${txId} (second wallet ${approver.address})`, r.hash as Hex, account, log);
  gov.pending = (gov.pending ?? []).filter((p) => p.txId !== txId);
  saveGov(gov);
  return r.hash as Hex;
}

/**
 * Moving the main names to mainnet: grant the MAINNET meter keys (ensureMeterKeys, NETWORK=mainnet) and revoke the
 * TESTNET meter keys' per-key grants on the main resolvers, so a testnet key can never write a mainnet plant record.
 * The EOA does this with its admin roles (kept as break-glass).
 */
export async function revokeTestnetMeterKeys(log: Log) {
  const { meterKeyEnvFor } = await import("./records.ts");
  const ens = loadEns("main");
  const me = owner();
  for (const plant of ["roof-lagos", "solar-sim", "wind-sim"] as const) {
    const raw = process.env[meterKeyEnvFor("testnet", plant)]?.trim();
    if (!raw) continue;
    const key = privateKeyToAccount(hexKey(raw)).address;
    const resolver = ens.subnames[plant]!.resolver! as Hex;
    const name = fullName(ens, plant);
    for (const k of ["meter-topic", "last-reading"]) {
      const [, resource, roleBitmap] = (await pc.readContract({ address: resolver, abi: ABI.Resolver as Abi, functionName: "decodeSetter", args: [setterBlob(name, k)] })) as [Hex, bigint, bigint];
      const has = (await pc.readContract({ address: resolver, abi: ABI.Resolver as Abi, functionName: "hasRoles", args: [resource, roleBitmap, key] })) as boolean;
      if (!has) continue;
      const { request } = await pc.simulateContract({ account: me, address: resolver, abi: ABI.Resolver as Abi, functionName: "revokeRoles", args: [resource, roleBitmap, key] });
      const hash = await walletFor(me).writeContract(request);
      await confirm(`${name}: revoke testnet meter key ${key} on ${k}`, hash, null, log);
    }
  }
}

// ---- revoke the EOA's direct writes (break-glass admin stays) ----

/**
 * After governance is verified: take the name owner's (EOA's) own root SET_TEXT and SET_DATA on every main resolver,
 * so records change only through the Routine / Sensitive Accounts and the meter keys' per-key grants.
 * The EOA KEEPS the admin bits (role << 128): it can still grant and revoke, and could grant itself back
 * in an emergency. That is the documented break-glass key. Idempotent: a resolver already revoked is skipped.
 */
export async function revokeEoaWrites(gov: GovState, log: Log, opts: { dryRun?: boolean } = {}) {
  const ens = loadEns("main");
  const me = owner();
  const bits = RES.SET_TEXT | RES.SET_DATA;
  const has = (r: Hex, bm: bigint) => pc.readContract({ address: r, abi: ABI.Resolver as Abi, functionName: "hasRootRoles", args: [bm, me.address] }) as Promise<boolean>;
  for (const sub of SUBNAMES) {
    const name = fullName(ens, sub);
    const r = ens.subnames[sub]!.resolver! as Hex;
    const text = await has(r, RES.SET_TEXT);
    const data = await has(r, RES.SET_DATA);
    if (!text && !data) {
      log(`  ${name}: EOA has no direct writes (already revoked)`);
      continue;
    }
    if (opts.dryRun) {
      log(`  ${name}: would revoke EOA ${[text && "SET_TEXT", data && "SET_DATA"].filter(Boolean).join(" + ")} (admin kept)`);
      continue;
    }
    const { request } = await pc.simulateContract({ account: me, address: r, abi: ABI.Resolver as Abi, functionName: "revokeRootRoles", args: [bits, me.address] });
    const hash = await walletFor(me).writeContract(request);
    await confirm(`${name}: revoke EOA SET_TEXT + SET_DATA`, hash, null, log);
    (gov.revoked ??= {})[name] = etherscanTx(hash);
  }
}

/** The EOA cannot write any record directly, but still holds the admin bits (break-glass). */
export async function verifyEoaRevoked(log: Log): Promise<boolean> {
  const ens = loadEns("main");
  const me = owner();
  let ok = true;
  for (const sub of SUBNAMES) {
    const name = fullName(ens, sub);
    const r = ens.subnames[sub]!.resolver! as Hex;
    const read = (bm: bigint) => pc.readContract({ address: r, abi: ABI.Resolver as Abi, functionName: "hasRootRoles", args: [bm, me.address] }) as Promise<boolean>;
    const [text, data, adminText, adminData] = await Promise.all([read(RES.SET_TEXT), read(RES.SET_DATA), read(RES.SET_TEXT << 128n), read(RES.SET_DATA << 128n)]);
    // And for real: a direct setText from the EOA must revert.
    const blocked = await pc
      .simulateContract({ account: me, address: r, abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), "hedera-account", "hedera:mainnet:0.0.1"] })
      .then(() => false)
      .catch(() => true);
    const good = !text && !data && adminText && adminData && blocked;
    if (!good) ok = false;
    log(`  ${good ? "ok  " : "FAIL"} ${name}: direct SET_TEXT ${text}, SET_DATA ${data}, admin kept ${adminText && adminData}, EOA setText reverts ${blocked}`);
  }
  return ok;
}
