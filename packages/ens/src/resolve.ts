// resolveAgent(name): typed records through the UniversalResolver only (what any outsider would do),
// plus checks: the ENSIP-28 consent proof recovers to the listed account and hasn't expired; the UAID recomputes.
import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, parseAbi, recoverTypedDataAddress, type Hex } from "viem";
import { ENS, publicClient } from "./config.ts";
import { accountsKey, CONSENT_TYPES, consentDomain, dnsEncode, namehash, proofKey, uaid } from "./encode.ts";

const UR = parseAbi(["function resolve(bytes name, bytes data) view returns (bytes, address)"]);
const REC = parseAbi([
  "function text(bytes32 node, string key) view returns (string)",
  "function data(bytes32 node, string key) view returns (bytes)",
]);

export const HEDERA_EVM_CHAIN: Record<string, number> = { "hedera:mainnet": 295, "hedera:testnet": 296 };
export const TEXT_KEYS = ["agent-context", "agent-endpoint[web]", "hedera-account", "uaid", "grid-zone", "tech", "capacity-kw", "lat", "lon", "place", "meter-topic", "last-reading", "market-topic", "audit-topic", "certificate-collection", "usd-token", "seller-audit-topic", "capacity-kwh", "max-kw", "efficiency"] as const;

export interface AgentRecord {
  name: string;
  resolver: string;
  text: Partial<Record<(typeof TEXT_KEYS)[number], string>>;
  hederaAccount?: { network: string; id: string };
  linked?: { chainId: number; account: string; expiresAt: number; consentValid: boolean; why?: string };
  paymentPreference?: Hex;
  uaidValid: boolean;
}

async function urCall(name: string, fn: "text" | "data", key: string): Promise<{ value: string | Hex; resolver: string }> {
  const call = encodeFunctionData({ abi: REC, functionName: fn, args: [namehash(name), key] });
  try {
    const [out, resolver] = (await publicClient().readContract({ address: ENS.universal, abi: UR, functionName: "resolve", args: [dnsEncode(name), call] })) as [Hex, string];
    return { value: decodeFunctionResult({ abi: REC, functionName: fn, data: out }) as string | Hex, resolver };
  } catch {
    return { value: fn === "text" ? "" : "0x", resolver: "" };
  }
}

export async function resolveAgent(name: string, now = new Date()): Promise<AgentRecord> {
  const text: AgentRecord["text"] = {};
  let resolver = "";
  const reads = await Promise.all(TEXT_KEYS.map((k) => urCall(name, "text", k)));
  TEXT_KEYS.forEach((k, i) => {
    if (reads[i].value) text[k] = String(reads[i].value);
    resolver ||= reads[i].resolver;
  });
  const rec: AgentRecord = { name, resolver, text, uaidValid: false };
  const m = /^(hedera:(?:mainnet|testnet)):(0\.0\.\d+)$/.exec(text["hedera-account"] ?? "");
  if (m) rec.hederaAccount = { network: m[1], id: m[2] };
  const chainId = m ? HEDERA_EVM_CHAIN[m[1]] : undefined;
  if (chainId) {
    const list = (await urCall(name, "data", accountsKey(chainId))).value as Hex;
    if (list && list !== "0x") {
      const n = (list.length - 2) / 64;
      const accounts = decodeAbiParameters(Array.from({ length: n }, () => ({ type: "address" as const })), list) as string[];
      const account = accounts[0];
      const proof = (await urCall(name, "data", proofKey(chainId, account))).value as Hex;
      let consentValid = false;
      let expiresAt = 0;
      let why: string | undefined;
      try {
        const [exp, sig] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], proof);
        expiresAt = Number(exp);
        const signer = await recoverTypedDataAddress({
          domain: consentDomain(ENS.chainId),
          types: CONSENT_TYPES,
          primaryType: "Consent",
          message: { node: namehash(name), accountChainId: BigInt(chainId), account: account as Hex, expiresAt: exp },
          signature: sig,
        });
        consentValid = signer.toLowerCase() === account.toLowerCase() && expiresAt * 1000 > now.getTime();
        if (!consentValid) why = signer.toLowerCase() !== account.toLowerCase() ? "signature is not from the listed account" : "consent expired";
      } catch {
        why = "no or malformed proof";
      }
      rec.linked = { chainId, account, expiresAt, consentValid, why };
    }
    const pp = (await urCall(name, "data", "payment-preference")).value as Hex;
    if (pp && pp !== "0x") rec.paymentPreference = pp;
  }
  if (m && text.uaid) {
    rec.uaidValid = text.uaid === uaid({ registry: "cleanhour", name, version: "1.0.0", protocol: "rest", nativeId: `${m[1]}:${m[2]}`, skills: [17] });
  }
  return rec;
}
