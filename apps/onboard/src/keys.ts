// Wallet signatures, pure. A Privy embedded wallet signs a raw 32-byte hash (secp256k1_sign, no EIP-191 prefix):
// the same bytes Hedera checks for an ECDSA key (keccak256 of the transaction body). We only ever get a signature
// and recover the public key from it; the wallet's private key never leaves Privy.
import { hexToBytes, keccak256, recoverPublicKey, toBytes, type Hex } from "viem";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** The message a new agent's owner signs. Binds the agent name and the signed-in user, so it can't be replayed. */
export const signupHash = (name: string, userId: string): Hex => keccak256(toBytes(`Cleanhour: make my wallet the approver of agent ${name} (user ${userId})`));

const SIG = /^0x[0-9a-fA-F]{130}$/;

/** Compressed (33-byte) public key hex of whoever signed `hash`. Throws on a malformed signature. */
export async function signerKey(hash: Hex, signature: string): Promise<string> {
  if (!SIG.test(signature)) throw new Error("signature must be 65 bytes hex");
  const u = hexToBytes(await recoverPublicKey({ hash, signature: signature as Hex }));
  const c = new Uint8Array(33);
  c[0] = u[64] & 1 ? 3 : 2;
  c.set(u.slice(1, 33), 1);
  return Buffer.from(c).toString("hex");
}

/** Hedera wants r||s (64 bytes) with a low s. */
export function hederaSig(signature: string): Uint8Array {
  if (!SIG.test(signature)) throw new Error("signature must be 65 bytes hex");
  const b = hexToBytes(signature as Hex);
  let s = BigInt(`0x${Buffer.from(b.slice(32, 64)).toString("hex")}`);
  if (s > N / 2n) s = N - s;
  const out = new Uint8Array(64);
  out.set(b.slice(0, 32), 0);
  out.set(hexToBytes(`0x${s.toString(16).padStart(64, "0")}`), 32);
  return out;
}
