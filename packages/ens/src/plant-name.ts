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

/** Create (or finish) the plant's name. `sellerKey` is the plant agent's Hedera ECDSA key (signs the consent). */
export async function ensurePlantName(p: PlantRecord, sellerKey: PrivateKeyLike, save: (ens: NonNullable<PlantRecord["ens"]>) => void, log: Log = console.log) {
  const st = loadEns();
  if (!st.label || !st.userRegistry) throw new Error("the ENS tree for this network is not set up");
  const me = owner();
  const name = fullName(st, p.name);
  const ens: NonNullable<PlantRecord["ens"]> = { ...(p.ens ?? { status: "pending" }), status: "pending", name, txs: { ...(p.ens?.txs ?? {}) } };
  save(ens);
  const bal = await pc.getBalance({ address: me.address });
  if (bal < parseEther("0.004")) throw new Error(`ENS owner has ${formatEther(bal)} Sepolia ETH; needs 0.004+ per plant`);

  // 1. the subname, owned by us (the platform), in the network's tree
  const expiry = await read<bigint>(ENS.ethRegistry, ABI.ETHRegistry, "findExpiry", [st.label]);
  const subRoles = REG.SET_RESOLVER | admin(REG.SET_RESOLVER) | REG.SET_SUBREGISTRY | admin(REG.SET_SUBREGISTRY);
  if ((await read<string>(st.userRegistry, ABI.UserRegistry, "findOwner", [p.name])) === zeroAddress) {
    const rc = await send(me, `subname ${p.name}`, st.userRegistry, ABI.UserRegistry, "register", [p.name, me.address, zeroAddress, zeroAddress, subRoles, expiry], log);
    ens.txs!.register = rc.transactionHash;
    save(ens);
  }
  const tokenId = await read<bigint>(st.userRegistry, ABI.UserRegistry, "findTokenId", [p.name]);
  // 2. its own resolver
  if (!ens.resolver) {
    const init = encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "initialize", args: [[{ account: me.address, roleBitmap: allOf(RES) }], []] });
    ens.resolver = await deployProxy(me, `resolver:${st.prefix ? `${st.prefix}.` : ""}${st.label}:${p.name}`, ENS.resolverImpl, init, log);
    save(ens);
  }
  if ((await read<string>(st.userRegistry, ABI.UserRegistry, "getResolver", [p.name])).toLowerCase() !== ens.resolver.toLowerCase()) {
    const rc = await send(me, `setResolver ${p.name}`, st.userRegistry, ABI.UserRegistry, "setResolver", [tokenId, ens.resolver], log);
    ens.txs!.resolver = rc.transactionHash;
    save(ens);
  }
  // 3. records, same keys as the fleet's plants, plus the meter source label
  if (!ens.txs!.records) {
    const hederaId = p.accounts.seller!;
    const agent = privateKeyToAccount(`0x${sellerKey.toStringRaw()}` as Hex);
    const expiresAt = consentExpiry();
    const signature = await agent.signTypedData({
      domain: consentDomain(ENS.chainId),
      types: CONSENT_TYPES,
      primaryType: "Consent",
      message: { node: namehash(name), accountChainId: BigInt(cfg.evmChainId), account: agent.address, expiresAt },
    });
    const source = p.meter.source === "sim" ? "simulated" : p.meter.source === "push" ? "self-reported (owner's meter)" : "vendor-read meter";
    const text: Record<string, string> = {
      "agent-context": JSON.stringify({ project: "Cleanhour", network: `hedera ${cfg.network}`, role: "seller", does: `A ${p.spec.capacityKw} kW ${p.spec.tech} plant in ${p.spec.place}, signed up by its owner. Meter: ${source}. Posts hourly readings to its meter topic and sells certificates on the market topic.`, note: "Demo attestations, not accredited registry certificates." }),
      "hedera-account": `${cfg.x402Network}:${hederaId}`,
      uaid: uaid({ registry: "cleanhour", name, version: "1.0.0", protocol: "rest", nativeId: `${cfg.x402Network}:${hederaId}`, skills: [17] }),
      "grid-zone": p.spec.zone,
      tech: p.spec.tech,
      "capacity-kw": String(p.spec.capacityKw),
      lat: p.spec.lat.toFixed(2),
      lon: p.spec.lon.toFixed(2),
      place: p.spec.place,
      "meter-topic": p.meterTopic!,
      "meter-source": p.meter.source,
    };
    const data: Record<string, Hex> = {
      [accountsKey(cfg.evmChainId)]: encodeAccounts([agent.address]),
      [proofKey(cfg.evmChainId, agent.address)]: encodeProof(expiresAt, signature),
      "payment-preference": erc7930(cfg.evmChainId, longZero(usdToken())),
    };
    const calls = [
      ...Object.entries(text).map(([k, v]) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), k, v] })),
      ...Object.entries(data).map(([k, v]) => encodeFunctionData({ abi: ABI.Resolver as Abi, functionName: "setData", args: [dnsEncode(name), k, v] })),
    ];
    const rc = await send(me, `records ${name}`, ens.resolver, ABI.Resolver, "multicall", [calls], log);
    ens.txs!.records = rc.transactionHash;
    save(ens);
  }
  // 4. the plant's meter key: funded, and allowed to write only meter-topic and last-reading on this name
  const meter = plantMeterKey(p.name);
  ens.meterKey = meter.address;
  const want = parseEther(PLANT_METER_ETH);
  const mbal = await pc.getBalance({ address: meter.address });
  if (mbal < want / 2n) {
    const hash = await walletFor(me).sendTransaction({ to: meter.address, value: want - mbal });
    await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
    ens.txs!.meterFund = hash;
    log(`  funded ${p.name} meter key ${etherscanTx(hash)}`);
  }
  for (const key of ["meter-topic", "last-reading"]) {
    const can = await pc
      .simulateContract({ account: meter, address: ens.resolver as Hex, abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, "probe"] })
      .then(() => true)
      .catch(() => false);
    if (!can) await send(me, `grant ${p.name} meter key setText(${key})`, ens.resolver, ABI.Resolver, "grantSetterRoles", [blob(name, key), meter.address], log);
  }
  ens.status = "done";
  save(ens);
  return ens;
}

/** The plant's meter key writes its latest reading (the only records it may touch). */
export async function writePlantLastReading(p: PlantRecord, value: { hour: string; kWh: string; seq: number }, log: Log) {
  if (p.ens?.status !== "done" || !p.ens.resolver || !p.ens.name) return;
  return send(plantMeterKey(p.name), `${p.name} last-reading ${value.hour}`, p.ens.resolver, ABI.Resolver, "setText", [dnsEncode(p.ens.name), "last-reading", JSON.stringify(value)], log);
}
