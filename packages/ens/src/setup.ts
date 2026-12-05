// Idempotent ENS setup on Sepolia: name → UserRegistry → subnames → one PermissionedResolver each →
// records (only differences, one multicall per resolver) → meter-key grants. Reads chain state first.
import {
  BaseError,
  ContractFunctionRevertedError,
  decodeFunctionResult,
  parseAbi,
  decodeAbiParameters,
  decodeEventLog,
  encodeFunctionData,
  formatEther,
  keccak256,
  parseEther,
  toHex,
  zeroAddress,
  type Abi,
  type Hex,
  type PrivateKeyAccount,
} from "viem";
import { ABI, ENS, REG, RES, SUBNAMES, TEST_LABEL, admin, allOf, etherscanTx, fullName, lastReadingGas, loadEns, meterFundETH, owner, publicClient, saveEns, walletFor, type EnsState, type Subname } from "./config.ts";
import { dnsEncode, namehash, proofKey } from "./encode.ts";
import { desiredRecords, isPlant, meterAccount, PLANT_SUBNAMES, type Desired } from "./records.ts";
import { cfg } from "@cleanhour/hedera";

type Log = (s: string) => void;
const pc = publicClient();

export function why(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (r) return `${r.data?.errorName ?? "revert"}(${(r.data?.args ?? []).map(String).join(", ")})`;
    return e.shortMessage;
  }
  return (e as Error).message;
}

const MAX_GWEI = 50n;
/** Simulate, send, wait. Throws on revert. */
export async function send(account: PrivateKeyAccount, label: string, address: string, abi: unknown, functionName: string, args: unknown[], log: Log) {
  const gasPrice = await pc.getGasPrice();
  if (gasPrice > MAX_GWEI * 1_000_000_000n) throw new Error(`Sepolia gas price ${gasPrice} above ${MAX_GWEI} gwei cap`);
  const { request } = await pc.simulateContract({ account, address: address as Hex, abi: abi as Abi, functionName, args });
  const hash = await walletFor(account).writeContract(request);
  const rc = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`${label} reverted: ${etherscanTx(hash)}`);
  log(`  ${label}: gas ${rc.gasUsed} ${etherscanTx(hash)}`);
  return rc;
}

export const read = <T>(address: string, abi: unknown, functionName: string, args: unknown[] = []) =>
  pc.readContract({ address: address as Hex, abi: abi as Abi, functionName, args }) as Promise<T>;

/** Deterministic proxy salt: the same purpose always predicts the same address, so a re-run finds it. */
export async function deployProxy(me: PrivateKeyAccount, purpose: string, impl: string, initData: Hex, log: Log): Promise<string> {
  const salt = BigInt(keccak256(toHex(`cleanhour:${purpose}`)));
  const predicted = await read<string>(ENS.factory, ABI.Factory, "predictProxyAddress", [me.address, salt]);
  const code = await pc.getCode({ address: predicted as Hex });
  if (code && code !== "0x") return predicted;
  const rc = await send(me, `deploy ${purpose}`, ENS.factory, ABI.Factory, "deployProxy", [impl, salt, initData], log);
  for (const l of rc.logs) {
    try {
      const ev = decodeEventLog({ abi: ABI.Factory as Abi, data: l.data, topics: l.topics }) as { eventName: string; args: { proxyAddress?: string } };
      if (ev.eventName === "ProxyDeployed" && ev.args.proxyAddress) return ev.args.proxyAddress;
    } catch {
      /* other events */
    }
  }
  return predicted;
}

const YEAR = 31_536_000n;

/** Register the parent name with our own UserRegistry as subregistry. */
export async function ensureName(st: EnsState, log: Log) {
  const me = owner();
  if (!st.label) {
    for (const label of ["cleanhour", "cleanhour-market"]) {
      const holder = await read<string>(ENS.ethRegistry, ABI.ETHRegistry, "findOwner", [label]);
      if (holder.toLowerCase() === me.address.toLowerCase() || (await read<boolean>(ENS.registrar, ABI.ETHRegistrar, "isAvailable", [label]))) {
        st.label = label;
        break;
      }
    }
    if (!st.label) throw new Error("no candidate name available");
    saveEns(st);
  }
  const label = st.label;
  if (!st.userRegistry) {
    const init = encodeFunctionData({ abi: ABI.UserRegistry as Abi, functionName: "initialize", args: [[{ account: me.address, roleBitmap: allOf(REG) }]] });
    st.userRegistry = await deployProxy(me, `userregistry:${label}`, ENS.userRegistryImpl, init, log);
    saveEns(st);
  }
  const holder = await read<string>(ENS.ethRegistry, ABI.ETHRegistry, "findOwner", [label]);
  if (holder.toLowerCase() !== me.address.toLowerCase()) {
    const min = await read<bigint>(ENS.registrar, ABI.ETHRegistrar, "MIN_REGISTER_DURATION");
    const duration = min > YEAR ? min : YEAR;
    const secret = keccak256(toHex(`cleanhour-secret:${label}:${me.address}`));
    const ref = `0x${"00".repeat(32)}`;
    const c = await read<Hex>(ENS.registrar, ABI.ETHRegistrar, "makeCommitment", [label, me.address, secret, st.userRegistry, zeroAddress, duration, ref]);
    const [base, prem] = await read<[bigint, bigint]>(ENS.registrar, ABI.ETHRegistrar, "getRegisterPrice", [label, duration, ENS.mockUsdc]);
    await send(me, "MockUSDC mint", ENS.mockUsdc, ABI.MockUSDC, "mint", [me.address, base + prem], log);
    await send(me, "MockUSDC approve", ENS.mockUsdc, ABI.MockUSDC, "approve", [ENS.registrar, base + prem], log);
    const at = await read<bigint>(ENS.registrar, ABI.ETHRegistrar, "commitmentAt", [c]);
    if (at === 0n) await send(me, "commit", ENS.registrar, ABI.ETHRegistrar, "commit", [c], log);
    const minAge = await read<bigint>(ENS.registrar, ABI.ETHRegistrar, "MIN_COMMITMENT_AGE");
    log(`  waiting ${minAge}s + 15s (commit-reveal)`);
    await new Promise((r) => setTimeout(r, (Number(minAge) + 15) * 1000));
    const rc = await send(me, `register ${label}.eth`, ENS.registrar, ABI.ETHRegistrar, "register", [label, me.address, secret, st.userRegistry, zeroAddress, duration, ENS.mockUsdc, ref], log);
    st.registered = rc.transactionHash;
    saveEns(st);
  }
  if (!st.parentSet) {
    const [parent] = await read<[string, string]>(st.userRegistry!, ABI.UserRegistry, "getParent");
    if (parent.toLowerCase() !== ENS.ethRegistry.toLowerCase()) {
      const rc = await send(me, "UserRegistry setParent", st.userRegistry!, ABI.UserRegistry, "setParent", [ENS.ethRegistry, label], log);
      st.parentSet = rc.transactionHash;
    } else st.parentSet = "already";
    saveEns(st);
  }
  log(`name ${label}.eth: owner ok, subregistry ${st.userRegistry}`);
}

/**
 * The test branch: test.<label>.eth is a subname of the main name with its own UserRegistry, which holds the
 * six test agent names. The main name must exist first (it is never re-registered here).
 */
export async function ensureTestBranch(st: EnsState, log: Log) {
  const me = owner();
  const main = loadEns("main");
  if (!main.label || !main.userRegistry) throw new Error("the main name must exist first (state/ens-sepolia.json)");
  st.label = main.label;
  st.parentRegistry = main.userRegistry;
  if (!st.userRegistry) {
    const init = encodeFunctionData({ abi: ABI.UserRegistry as Abi, functionName: "initialize", args: [[{ account: me.address, roleBitmap: allOf(REG) }]] });
    st.userRegistry = await deployProxy(me, `userregistry:${TEST_LABEL}.${main.label}`, ENS.userRegistryImpl, init, log);
    saveEns(st);
  }
  const expiry = await read<bigint>(ENS.ethRegistry, ABI.ETHRegistry, "findExpiry", [main.label]);
  const subRoles = REG.SET_RESOLVER | admin(REG.SET_RESOLVER) | REG.SET_SUBREGISTRY | admin(REG.SET_SUBREGISTRY);
  const holder = await read<string>(main.userRegistry, ABI.UserRegistry, "findOwner", [TEST_LABEL]);
  if (holder === zeroAddress) {
    await send(me, `subname ${TEST_LABEL}.${main.label}.eth -> its own registry`, main.userRegistry, ABI.UserRegistry, "register", [TEST_LABEL, me.address, st.userRegistry, zeroAddress, subRoles, expiry], log);
  } else {
    const sub = await read<string>(main.userRegistry, ABI.UserRegistry, "getSubregistry", [TEST_LABEL]);
    if (sub.toLowerCase() !== st.userRegistry.toLowerCase()) {
      const tokenId = await read<bigint>(main.userRegistry, ABI.UserRegistry, "findTokenId", [TEST_LABEL]);
      await send(me, `setSubregistry ${TEST_LABEL}`, main.userRegistry, ABI.UserRegistry, "setSubregistry", [tokenId, st.userRegistry], log);
    }
  }
  const [parent] = await read<[string, string]>(st.userRegistry, ABI.UserRegistry, "getParent");
  if (parent.toLowerCase() !== main.userRegistry.toLowerCase()) {
    const rc = await send(me, `test registry setParent`, st.userRegistry, ABI.UserRegistry, "setParent", [main.userRegistry, TEST_LABEL], log);
    st.parentSet = rc.transactionHash;
  }
  saveEns(st);
  log(`name ${fullName(st)}: registry ${st.userRegistry} under ${main.label}.eth`);
}

export async function ensureSubnames(st: EnsState, log: Log) {
  const me = owner();
  const expiry = await read<bigint>(ENS.ethRegistry, ABI.ETHRegistry, "findExpiry", [st.label!]);
  const subRoles = REG.SET_RESOLVER | admin(REG.SET_RESOLVER) | REG.SET_SUBREGISTRY | admin(REG.SET_SUBREGISTRY);
  const resInit = encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "initialize", args: [[{ account: me.address, roleBitmap: allOf(RES) }], []] });
  for (const sub of SUBNAMES) {
    const s = (st.subnames[sub] ??= {});
    const holder = await read<string>(st.userRegistry!, ABI.UserRegistry, "findOwner", [sub]);
    if (holder === zeroAddress) await send(me, `subname ${sub}`, st.userRegistry!, ABI.UserRegistry, "register", [sub, me.address, zeroAddress, zeroAddress, subRoles, expiry], log);
    s.tokenId = (await read<bigint>(st.userRegistry!, ABI.UserRegistry, "findTokenId", [sub])).toString();
    if (!s.resolver) {
      s.resolver = await deployProxy(me, `resolver:${st.prefix ? `${st.prefix}.` : ""}${st.label}:${sub}`, ENS.resolverImpl, resInit, log);
      saveEns(st);
    }
    const current = await read<string>(st.userRegistry!, ABI.UserRegistry, "getResolver", [sub]);
    if (current.toLowerCase() !== s.resolver.toLowerCase()) {
      const rc = await send(me, `setResolver ${sub}`, st.userRegistry!, ABI.UserRegistry, "setResolver", [BigInt(s.tokenId), s.resolver], log);
      s.resolverSet = rc.transactionHash;
    }
    saveEns(st);
  }
  log(`subnames: ${SUBNAMES.map((s) => `${s} → ${st.subnames[s]!.resolver}`).join(", ")}`);
}

// ---- record reads straight from a resolver (setup); the buyer uses the UniversalResolver (resolve.ts) ----
const RECORD_ABI = parseAbi([
  "function text(bytes32 node, string key) view returns (string)",
  "function data(bytes32 node, string key) view returns (bytes)",
]);
async function resolverCall<T>(resolver: string, name: string, fn: "text" | "data", key: string): Promise<T> {
  const call = encodeFunctionData({ abi: RECORD_ABI, functionName: fn, args: [namehash(name), key] });
  const out = await read<Hex>(resolver, ABI.Resolver, "resolve", [dnsEncode(name), call]);
  return decodeFunctionResult({ abi: RECORD_ABI, functionName: fn, data: out }) as T;
}
export const readText = (resolver: string, name: string, key: string) => resolverCall<string>(resolver, name, "text", key);
export const readData = (resolver: string, name: string, key: string) => resolverCall<Hex>(resolver, name, "data", key);

/** Diff desired vs on-chain. A still-valid consent proof (> 30 days left, same account list) is kept. Pure on inputs. */
export function diffRecords(desired: Desired, current: { text: Record<string, string>; data: Record<string, Hex> }, nowSec: number) {
  const text = Object.entries(desired.text).filter(([k, v]) => current.text[k] !== v);
  const data = Object.entries(desired.data).filter(([k, v]) => {
    const cur = current.data[k] ?? "0x";
    if (cur.toLowerCase() === v.toLowerCase()) return false;
    if (k.includes("][") && cur !== "0x") {
      try {
        const [exp] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], cur);
        if (Number(exp) > nowSec + 30 * 86400) return false; // still valid: don't re-sign every run
      } catch {
        /* malformed: rewrite */
      }
    }
    return true;
  });
  return { text, data };
}

export async function ensureRecords(st: EnsState, log: Log) {
  const me = owner();
  for (const sub of SUBNAMES) {
    const name = fullName(st, sub);
    const resolver = st.subnames[sub]!.resolver!;
    // Governed fleet: once the EOA's SET_TEXT is revoked (it keeps admin as break-glass), records change only
    // through the Bloxchain Accounts. Say so instead of failing on a revert.
    const direct = await read<boolean>(resolver, ABI.Resolver, "hasRootRoles", [RES.SET_TEXT, me.address]);
    if (!direct) {
      log(`records ${name}: governed (the EOA holds admin only); use pnpm gov:switch`);
      continue;
    }
    const desired = await desiredRecords(sub, name);
    const current = { text: {} as Record<string, string>, data: {} as Record<string, Hex> };
    for (const k of Object.keys(desired.text)) current.text[k] = await readText(resolver, name, k);
    for (const k of Object.keys(desired.data)) current.data[k] = await readData(resolver, name, k);
    const d = diffRecords(desired, current, Math.floor(Date.now() / 1000));
    if (!d.text.length && !d.data.length) {
      log(`records ${name}: up to date`);
      continue;
    }
    const calls = [
      ...d.text.map(([k, v]) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), k, v] })),
      ...d.data.map(([k, v]) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setData", args: [dnsEncode(name), k, v] })),
    ];
    await send(me, `records ${name} (${d.text.map(([k]) => k).concat(d.data.map(([k]) => (k.includes("][") ? "accounts proof" : k))).join(", ")})`, resolver, ABI.Resolver, "multicall", [calls], log);
  }
}

/** The setter blob that scopes a grant to setText(key) on this resolver (the name inside is ignored). */
const setterBlob = (name: string, key: string) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, ""] });

/** Meter keys: generated if missing, funded to meterFundETH, granted setText(meter-topic|last-reading) on their own plant only. */
export async function ensureMeterKeys(st: EnsState, log: Log) {
  const me = owner();
  const want = parseEther(meterFundETH);
  for (const plant of PLANT_SUBNAMES) {
    const acct = meterAccount(plant, true);
    const bal = await pc.getBalance({ address: acct.address });
    if (bal < want / 2n) {
      const hash = await walletFor(me).sendTransaction({ to: acct.address, value: want - bal });
      await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
      log(`  funded ${plant} meter key with ${formatEther(want - bal)} ETH ${etherscanTx(hash)}`);
    }
    const resolver = st.subnames[plant]!.resolver!;
    const name = fullName(st, plant);
    for (const key of ["meter-topic", "last-reading"]) {
      // Skip the grant when a simulated write by the meter key already passes (role present).
      const can = await pc
        .simulateContract({ account: acct, address: resolver as Hex, abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, "probe"] })
        .then(() => true)
        .catch(() => false);
      if (can) continue;
      await send(me, `grant ${plant} meter key setText(${key})`, resolver, ABI.Resolver, "grantSetterRoles", [setterBlob(name, key), acct.address], log);
    }
  }
}

/** Owner ETH check before a full setup: refuse with the shortfall. */
export async function ownerBalanceCheck(neededGas: bigint, log: Log) {
  const me = owner();
  const [bal, price] = await Promise.all([pc.getBalance({ address: me.address }), pc.getGasPrice()]);
  const p = price * 2n > 50_000_000n ? price * 2n : 50_000_000n; // twice the live price, floor 0.05 gwei
  // Only the meter keys below half their float get funded (ensureMeterKeys tops them up to meterFundETH).
  let meterTopUps = 0n;
  for (const plant of PLANT_SUBNAMES) {
    const k = meterAccount(plant, true);
    const b = await pc.getBalance({ address: k.address });
    if (b < parseEther(meterFundETH) / 2n) meterTopUps += parseEther(meterFundETH) - b;
  }
  const need = (neededGas * p * 3n) / 2n + meterTopUps;
  log(`owner balance ${formatEther(bal)} ETH; worst case needed ~${formatEther(need)} ETH`);
  if (bal < need) throw new Error(`owner short by ${formatEther(need - bal)} Sepolia ETH`);
}

/** Before a replay: each meter key must afford `writes` last-reading updates. Refuse with the shortfall. */
export async function meterBalanceCheck(writes: number): Promise<string[]> {
  const price = await pc.getGasPrice();
  const p = price * 2n > 1_000_000_000n ? price * 2n : 1_000_000_000n;
  const need = lastReadingGas * BigInt(writes) * p;
  const short: string[] = [];
  for (const plant of PLANT_SUBNAMES) {
    const acct = meterAccount(plant);
    const bal = await pc.getBalance({ address: acct.address });
    if (bal < need) short.push(`${plant} meter key: has ${formatEther(bal)} ETH, needs ~${formatEther(need)} for ${writes} last-reading writes`);
  }
  return short;
}

/** The meter key writes the plant's latest reading (only these two records are allowed). */
export async function writeLastReading(st: EnsState, plant: string, value: { hour: string; kWh: string; seq: number }, log: Log) {
  if (!isPlant(plant)) throw new Error(`not a plant: ${plant}`);
  const acct = meterAccount(plant);
  const name = fullName(st, plant);
  const resolver = st.subnames[plant]!.resolver!;
  return send(acct, `${plant} last-reading ${value.hour}`, resolver, ABI.Resolver, "setText", [dnsEncode(name), "last-reading", JSON.stringify(value)], log);
}

export async function setupAll(log: Log = console.log) {
  const st = loadEns();
  const built = !!st.label && !!st.userRegistry && SUBNAMES.every((n) => st.subnames[n]?.resolver);
  await ownerBalanceCheck(built ? 4_000_000n : 16_000_000n, log); // a re-run only rewrites records
  if (st.tree === "test") await ensureTestBranch(st, log);
  else await ensureName(st, log);
  await ensureSubnames(st, log);
  // The main names carry real-money records: they change only through the governed Accounts.
  if (st.tree === "main") log("records on the main names are governed: NETWORK=mainnet pnpm gov:switch");
  else await ensureRecords(st, log);
  await ensureMeterKeys(st, log);
  log(`ENS ready: ${SUBNAMES.map((s) => fullName(st, s)).join(", ")} (records follow NETWORK=${cfg.network})`);
  return st;
}

export { proofKey };
