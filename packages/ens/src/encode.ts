// Pure encoders for the ENS records: DNS names, ENSIP-28 consent (EIP-712), ERC-7930 (ENSIP-31), HCS-14 UAIDs.
import { createHash } from "node:crypto";
import { encodeAbiParameters, namehash, toHex, type Hex } from "viem";
import { packetToBytes } from "viem/ens";

/** Resolver setters take the DNS wire-format name, not a namehash. */
export const dnsEncode = (name: string): Hex => toHex(packetToBytes(name));
export { namehash };

// ---- ENSIP-28: ENS Name Owned Accounts (draft) ----
export const CONSENT_TYPES = {
  Consent: [
    { name: "node", type: "bytes32" },
    { name: "accountChainId", type: "uint256" },
    { name: "account", type: "address" },
    { name: "expiresAt", type: "uint256" },
  ],
} as const;
/** The records live on Sepolia, so the domain chainId is Sepolia's (11155111). No verifyingContract. */
export const consentDomain = (recordsChainId: number) => ({ name: "ENS Name Owned Accounts", version: "1", chainId: recordsChainId }) as const;
export const accountsKey = (chainId: number) => `accounts[${chainId}]`;
export const proofKey = (chainId: number, account: string) => `accounts[${chainId}][${account.toLowerCase()}]`;
export const encodeAccounts = (accounts: Hex[]) => encodeAbiParameters(accounts.map(() => ({ type: "address" })), accounts);
export const encodeProof = (expiresAt: bigint, signature: Hex) =>
  encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);

// ---- ERC-7930 Interoperable Address v1 (used by ENSIP-31 payment-preference) ----
/** EVM chain (type 0x0000), chain reference = chain id big-endian minimal bytes, then the 20-byte address. */
export function erc7930(chainId: number, address: Hex): Hex {
  let ref = BigInt(chainId).toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  const addr = address.toLowerCase().replace(/^0x/, "");
  if (addr.length !== 40) throw new Error("address must be 20 bytes");
  const b = (n: number) => n.toString(16).padStart(2, "0");
  return `0x0001` + `0000` + b(ref.length / 2) + ref + b(20) + addr as Hex;
}
/** Hedera entity 0.0.N as its long-zero EVM address. */
export function longZero(entity: string): Hex {
  const m = /^0\.0\.(\d+)$/.exec(entity);
  if (!m) throw new Error(`bad entity id ${entity}`);
  return `0x${BigInt(m[1]).toString(16).padStart(40, "0")}` as Hex;
}

// ---- HCS-14 Universal Agent ID (draft): uaid:aid:<base58(sha384(canonical JSON))>;params ----
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export interface AidFields {
  registry: string;
  name: string;
  version: string;
  protocol: string;
  nativeId: string;
  skills: number[];
}

/** Canonical JSON: trimmed strings, lowercase registry/protocol, skills sorted, keys sorted. */
export function canonicalAid(f: AidFields): string {
  for (const k of ["registry", "name", "version", "protocol", "nativeId"] as const) if (!f[k]?.trim()) throw new Error(`HCS-14: ${k} required`);
  for (const s of f.skills) if (!Number.isInteger(s) || (s >= 40 && s < 100) || s < 0) throw new Error(`HCS-14: bad skill ${s}`);
  const o = {
    name: f.name.trim(),
    nativeId: f.nativeId.trim(),
    protocol: f.protocol.trim().toLowerCase(),
    registry: f.registry.trim().toLowerCase(),
    skills: [...f.skills].sort((a, b) => a - b),
    version: f.version.trim(),
  };
  return JSON.stringify(o); // keys already in lexicographic order
}

export function uaid(f: AidFields): string {
  const id = base58(createHash("sha384").update(canonicalAid(f), "utf8").digest());
  const c = JSON.parse(canonicalAid(f)) as AidFields;
  return `uaid:aid:${id};uid=0;registry=${c.registry};proto=${c.protocol};nativeId=${c.nativeId}`;
}
