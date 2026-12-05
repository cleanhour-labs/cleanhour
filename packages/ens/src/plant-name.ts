// ENS name for a signed-up plant: <plant>.test.cleanhour.eth, made exactly like roof-lagos's (own PermissionedResolver,
// the same records, an ENSIP-28 consent signed by the plant's own seller key, and a Sepolia meter key allowed to
// write only meter-topic and last-reading). Buyers refuse a plant's offers until this resolves. Idempotent: every
// step reads chain state first, so a retry continues where it stopped.
import fs from "node:fs";
import path from "node:path";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { encodeFunctionData, formatEther, parseEther, zeroAddress, type Abi, type Hex } from "viem";
import { agentsDir, cfg, usdToken, type PlantRecord } from "@cleanhour/hedera";
import type { PrivateKey } from "@hiero-ledger/sdk";
type PrivateKeyLike = Pick<PrivateKey, "toStringRaw">;
import { ABI, ENS, REG, RES, admin, allOf, etherscanTx, fullName, loadEns, owner, publicClient, walletFor } from "./config.ts";
import { CONSENT_TYPES, accountsKey, consentDomain, dnsEncode, encodeAccounts, encodeProof, erc7930, longZero, namehash, proofKey, uaid } from "./encode.ts";
import { consentExpiry } from "./records.ts";
import { deployProxy, read, send } from "./setup.ts";

type Log = (s: string) => void;
const pc = publicClient();
const PLANT_METER_ETH = "0.002"; // ~ a week of hourly last-reading writes at Sepolia prices

function plantMeterKey(plant: string): PrivateKeyAccount {
  const f = path.join(agentsDir(), "keys", `${plant}.meter.key`);
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    fs.writeFileSync(f, generatePrivateKey(), { mode: 0o600, flag: "wx" });
  }
  return privateKeyToAccount(fs.readFileSync(f, "utf8").trim() as Hex);
}

const blob = (name: string, key: string) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, ""] });

type EnsProgress = { status: "pending" | "done" | "failed"; name?: string; resolver?: string; meterKey?: string; error?: string; txs?: Record<string, string> };

/**
 * One agent's name, end to end: subname (owned by us), its own resolver, records (+ ENSIP-28 consent signed by the
 * agent's own key) and, for plants, a meter key allowed to write only meter-topic and last-reading.
 */
async function ensureAgentName(o: {
  label: string;
  prev?: EnsProgress;
  agentKey: PrivateKeyLike;
  hederaId: string;
  text: Record<string, string>;
  meter: boolean;
  payable: boolean;
  save: (ens: EnsProgress) => void;
  log: Log;
}) {
  const st = loadEns();
  if (!st.label || !st.userRegistry) throw new Error("the ENS tree for this network is not set up");
  const me = owner();
  const name = fullName(st, o.label);
  const ens: EnsProgress = { ...(o.prev ?? { status: "pending" }), status: "pending", name, txs: { ...(o.prev?.txs ?? {}) } };
  o.save(ens);
  const bal = await pc.getBalance({ address: me.address });
  if (bal < parseEther("0.004")) throw new Error(`ENS owner has ${formatEther(bal)} Sepolia ETH; needs 0.004+ per name`);

  const expiry = await read<bigint>(ENS.ethRegistry, ABI.ETHRegistry, "findExpiry", [st.label]);
  const subRoles = REG.SET_RESOLVER | admin(REG.SET_RESOLVER) | REG.SET_SUBREGISTRY | admin(REG.SET_SUBREGISTRY);
  if ((await read<string>(st.userRegistry, ABI.UserRegistry, "findOwner", [o.label])) === zeroAddress) {
    const rc = await send(me, `subname ${o.label}`, st.userRegistry, ABI.UserRegistry, "register", [o.label, me.address, zeroAddress, zeroAddress, subRoles, expiry], o.log);
    ens.txs!.register = rc.transactionHash;
    o.save(ens);
  }
  const tokenId = await read<bigint>(st.userRegistry, ABI.UserRegistry, "findTokenId", [o.label]);
  if (!ens.resolver) {
    const init = encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "initialize", args: [[{ account: me.address, roleBitmap: allOf(RES) }], []] });
    ens.resolver = await deployProxy(me, `resolver:${st.prefix ? `${st.prefix}.` : ""}${st.label}:${o.label}`, ENS.resolverImpl, init, o.log);
    o.save(ens);
  }
  if ((await read<string>(st.userRegistry, ABI.UserRegistry, "getResolver", [o.label])).toLowerCase() !== ens.resolver.toLowerCase()) {
    const rc = await send(me, `setResolver ${o.label}`, st.userRegistry, ABI.UserRegistry, "setResolver", [tokenId, ens.resolver], o.log);
    ens.txs!.resolver = rc.transactionHash;
    o.save(ens);
  }
  if (!ens.txs!.records) {
    const agent = privateKeyToAccount(`0x${o.agentKey.toStringRaw()}` as Hex);
    const expiresAt = consentExpiry();
    const signature = await agent.signTypedData({
      domain: consentDomain(ENS.chainId),
      types: CONSENT_TYPES,
      primaryType: "Consent",
      message: { node: namehash(name), accountChainId: BigInt(cfg.evmChainId), account: agent.address, expiresAt },
    });
    const text: Record<string, string> = {
      ...o.text,
      "hedera-account": `${cfg.x402Network}:${o.hederaId}`,
      uaid: uaid({ registry: "cleanhour", name, version: "1.0.0", protocol: "rest", nativeId: `${cfg.x402Network}:${o.hederaId}`, skills: [17] }),
    };
    const data: Record<string, Hex> = {
      [accountsKey(cfg.evmChainId)]: encodeAccounts([agent.address]),
      [proofKey(cfg.evmChainId, agent.address)]: encodeProof(expiresAt, signature),
      ...(o.payable ? { "payment-preference": erc7930(cfg.evmChainId, longZero(usdToken())) } : {}),
    };
    const calls = [
      ...Object.entries(text).map(([k, v]) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), k, v] })),
      ...Object.entries(data).map(([k, v]) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setData", args: [dnsEncode(name), k, v] })),
    ];
    const rc = await send(me, `records ${name}`, ens.resolver, ABI.Resolver, "multicall", [calls], o.log);
    ens.txs!.records = rc.transactionHash;
    o.save(ens);
  }
  if (o.meter) {
    const meter = plantMeterKey(o.label);
    ens.meterKey = meter.address;
    const want = parseEther(PLANT_METER_ETH);
    const mbal = await pc.getBalance({ address: meter.address });
    if (mbal < want / 2n) {
      const hash = await walletFor(me).sendTransaction({ to: meter.address, value: want - mbal });
      await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
      ens.txs!.meterFund = hash;
      o.log(`  funded ${o.label} meter key ${etherscanTx(hash)}`);
    }
    for (const key of ["meter-topic", "last-reading"]) {
      const can = await pc
        .simulateContract({ account: meter, address: ens.resolver as Hex, abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, "probe"] })
        .then(() => true)
        .catch(() => false);
      if (!can) await send(me, `grant ${o.label} meter key setText(${key})`, ens.resolver, ABI.Resolver, "grantSetterRoles", [blob(name, key), meter.address], o.log);
    }
  }
  ens.status = "done";
  o.save(ens);
  return ens;
}

/** Create (or finish) a plant's name. `sellerKey` is the plant agent's Hedera ECDSA key (signs the consent). */
export async function ensurePlantName(p: PlantRecord, sellerKey: PrivateKeyLike, save: (ens: NonNullable<PlantRecord["ens"]>) => void, log: Log = console.log) {
  const source = p.meter.source === "sim" ? "simulated" : p.meter.source === "push" ? "self-reported (owner's meter)" : "vendor-read meter";
  return ensureAgentName({
    label: p.name,
    prev: p.ens,
    agentKey: sellerKey,
    hederaId: p.accounts.seller!,
    meter: true,
    payable: true,
    save,
    log,
    text: {
      "agent-context": JSON.stringify({ project: "Cleanhour", network: `hedera ${cfg.network}`, role: "seller", does: `A ${p.spec.capacityKw} kW ${p.spec.tech} plant in ${p.spec.place}, signed up by its owner. Meter: ${source}. Posts hourly readings to its meter topic and sells certificates on the market topic.`, note: "Demo attestations, not accredited registry certificates." }),
      "grid-zone": p.spec.zone,
      tech: p.spec.tech,
      "capacity-kw": String(p.spec.capacityKw),
      lat: p.spec.lat.toFixed(2),
      lon: p.spec.lon.toFixed(2),
      place: p.spec.place,
      "meter-topic": p.meterTopic!,
      "meter-source": p.meter.source,
    },
  });
}

/** Create (or finish) a signed-up buyer's name: who it is, its audit trail, its rules. No meter key. */
export async function ensureBuyerName(
  b: { name: string; accounts: { buyer?: string }; auditTopic?: string; rules: { budgetNGN: number; approvalThresholdUSD: string; load: { baseKwh: number } }; custody?: string; ens?: EnsProgress },
  buyerKey: PrivateKeyLike,
  save: (ens: EnsProgress) => void,
  log: Log = console.log,
) {
  return ensureAgentName({
    label: b.name,
    prev: b.ens,
    agentKey: buyerKey,
    hederaId: b.accounts.buyer!,
    meter: false,
    payable: false,
    save,
    log,
    text: {
      "agent-context": JSON.stringify({ project: "Cleanhour", network: `hedera ${cfg.network}`, role: "buyer", does: `Buys hourly clean-energy certificates for ${b.rules.load.baseKwh} kWh an hour, up to NGN ${b.rules.budgetNGN} a day, and asks its owner above ${b.rules.approvalThresholdUSD} USD.${b.custody === "owner" ? " Paid from its owner's own wallet." : ""}`, note: "Demo attestations, not accredited registry certificates." }),
      "audit-topic": b.auditTopic!,
      "grid-zone": "NG-LAGOS",
    },
  });
}

/** The plant's meter key writes its latest reading (the only records it may touch). */
export async function writePlantLastReading(p: PlantRecord, value: { hour: string; kWh: string; seq: number }, log: Log) {
  if (p.ens?.status !== "done" || !p.ens.resolver || !p.ens.name) return;
  return send(plantMeterKey(p.name), `${p.name} last-reading ${value.hour}`, p.ens.resolver, ABI.Resolver, "setText", [dnsEncode(p.ens.name), "last-reading", JSON.stringify(value)], log);
}
