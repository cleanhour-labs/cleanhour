// The agents' ENS names on Sepolia (ENSv2) are the directory: every topic, token and account id the
// interface reads comes from their text records, through the UniversalResolver, as any outsider would.
// Values are data: each one is checked against a strict shape before it is used.
import { BaseError, ContractFunctionRevertedError, createPublicClient, decodeFunctionResult, encodeFunctionData, http, namehash, parseAbi, toHex, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { PLANTS, STORAGE } from "./config.ts";
import type { Net } from "./network.ts";
import type { EnsNames, Ids, PlantRecord } from "./types.ts";

export const UNIVERSAL_RESOLVER = "0x24e1d8e068620b647ca097f961a61055f4f42d72"; // UniversalResolverV2 (docs.ens.domains/learn/deployments); the 0xeEeE proxy now reads another root
const DEFAULT_RPC = "https://ethereum-sepolia-rpc.publicnode.com";

const UR = parseAbi(["function resolve(bytes name, bytes data) view returns (bytes, address)"]);
const TEXT = parseAbi(["function text(bytes32 node, string key) view returns (string)"]);

const ID = /^0\.0\.\d{1,12}$/;
const ACCOUNT = /^hedera:(testnet|mainnet):(0\.0\.\d{1,12})$/;
const NAME = /^[a-z0-9-]{1,40}(\.[a-z0-9-]{1,40})*\.eth$/;

/** DNS wire format of an ENS name: each label as length + bytes, then a zero byte. */
export function dnsEncode(name: string): Hex {
  const out: number[] = [];
  for (const label of name.split(".")) {
    const b = new TextEncoder().encode(label);
    if (b.length < 1 || b.length > 63) throw new Error(`bad ENS label in ${name}`);
    out.push(b.length, ...b);
  }
  out.push(0);
  return toHex(new Uint8Array(out));
}

export type TextReader = (name: string, key: string) => Promise<string>;

/** Reads one text record through the UniversalResolver. An unset record reads as "". */
export function sepoliaReader(rpc = process.env.SEPOLIA_RPC_URL || DEFAULT_RPC): TextReader {
  const client = createPublicClient({ chain: sepolia, transport: http(rpc, { timeout: 10_000, retryCount: 2 }) });
  return async (name, key) => {
    try {
      const data = encodeFunctionData({ abi: TEXT, functionName: "text", args: [namehash(name), key] });
      const [out] = (await client.readContract({ address: UNIVERSAL_RESOLVER, abi: UR, functionName: "resolve", args: [dnsEncode(name), data] })) as [Hex, string];
      const v = decodeFunctionResult({ abi: TEXT, functionName: "text", data: out });
      return typeof v === "string" ? v : "";
    } catch (e) {
      // The resolver reverts for a name that has no resolver: that reads as unset. Network errors still throw.
      if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError)) return "";
      throw e;
    }
  };
}

const idOf = (x: string) => (ID.test(x) ? x : undefined);
/** The account id, only when the record names the network being read: a testnet id never shows as mainnet. */
const accountOn = (net: Net) => (x: string) => {
  const m = ACCOUNT.exec(x);
  return m && m[1] === net ? m[2] : undefined;
};

function lastReading(x: string): PlantRecord["lastReading"] {
  try {
    const r = JSON.parse(x) as Record<string, unknown>;
    const kWh = typeof r.kWh === "string" && /^\d{1,7}\.\d{3}$/.test(r.kWh) ? Number(r.kWh) : undefined;
    if (typeof r.hour === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}Z$/.test(r.hour) && kWh !== undefined && Number.isInteger(r.seq)) return { hour: r.hour, kWh, seq: r.seq as number };
  } catch {
    /* not JSON: ignore */
  }
  return undefined;
}

/**
 * Resolve the market from `issuer.<root>` and `dc-lagos.<root>`, each plant's facts from `<plant>.<root>`,
 * and the battery's account from `battery.<root>` when it has one.
 * The seller's account is the one every plant name lists. Returns an error string when a required record is missing.
 */
export async function idsFromEns(root: string, read: TextReader = sepoliaReader(), net: Net = "testnet"): Promise<{ ids: Ids | null; error?: string }> {
  if (!NAME.test(root)) return { ids: null, error: `bad ENS root ${root}` };
  const accountOf = accountOn(net);
  const issuer = `issuer.${root}`;
  const buyer = `dc-lagos.${root}`;
  const battery = `${STORAGE.ens}.${root}`;
  const get = (name: string, keys: string[]) => Promise.all(keys.map((k) => read(name, k))).then((vs) => Object.fromEntries(keys.map((k, i) => [k, vs[i].trim()])));
  const PLANT_KEYS = ["hedera-account", "meter-topic", "tech", "capacity-kw", "place", "grid-zone", "last-reading"];
  const [is, bu, bat, ...plants] = await Promise.all([
    get(issuer, ["hedera-account", "certificate-collection", "usd-token", "market-topic", "audit-topic", "seller-audit-topic"]),
    get(buyer, ["hedera-account", "audit-topic"]),
    get(battery, ["hedera-account"]),
    ...PLANTS.map((p) => get(`${p.name}.${root}`, PLANT_KEYS)),
  ]);

  const sellers = new Set(plants.map((p) => accountOf(p["hedera-account"])).filter(Boolean));
  const seller = sellers.size === 1 ? [...sellers][0] : undefined;
  const need = {
    collection: idOf(is["certificate-collection"]),
    usdToken: idOf(is["usd-token"]),
    market: idOf(is["market-topic"]),
    issuerAudit: idOf(is["audit-topic"]),
    sellerAudit: idOf(is["seller-audit-topic"]),
    buyerAudit: idOf(bu["audit-topic"]),
    issuerAccount: accountOf(is["hedera-account"]),
    buyerAccount: accountOf(bu["hedera-account"]),
    seller,
  };
  const other = net === "mainnet" ? "testnet" : "mainnet";
  if (!need.issuerAccount && ACCOUNT.exec(is["hedera-account"])?.[1] === other)
    return { ids: null, error: `${issuer} still lists a Hedera ${other} account: the ${net} records are not published on ${root} yet` };
  const missing = Object.entries(need).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return { ids: null, error: `ENS ${root} is missing ${missing.join(", ")}` };

  const meter: Record<string, string> = {};
  const records: Record<string, PlantRecord> = {};
  PLANTS.forEach((p, i) => {
    const r = plants[i];
    const topic = idOf(r["meter-topic"]);
    if (topic) meter[p.name] = topic;
    const cap = Number(r["capacity-kw"]);
    records[p.name] = {
      name: `${p.name}.${root}`,
      tech: /^(solar|wind)$/.test(r.tech) ? r.tech : undefined,
      capacityKw: Number.isFinite(cap) && cap > 0 ? cap : undefined,
      place: r.place && r.place.length <= 60 ? r.place : undefined,
      zone: /^[A-Z]{2}-[A-Z]{2,12}$/.test(r["grid-zone"]) ? r["grid-zone"] : undefined,
      lastReading: lastReading(r["last-reading"]),
    };
  });
  // The battery is optional: a market without one still resolves.
  const batteryAccount = accountOf(bat["hedera-account"]);
  const ens: EnsNames = { root, buyer, issuer, ...(batteryAccount ? { battery } : {}), plants: records };
  return {
    ids: {
      collection: need.collection!,
      usdToken: need.usdToken!,
      market: need.market!,
      audit: { buyer: need.buyerAudit!, issuer: need.issuerAudit!, seller: need.sellerAudit! },
      meter,
      accounts: { buyer: need.buyerAccount!, seller: need.seller!, issuer: need.issuerAccount!, ...(batteryAccount ? { battery: batteryAccount } : {}) },
      ens,
    },
  };
}
