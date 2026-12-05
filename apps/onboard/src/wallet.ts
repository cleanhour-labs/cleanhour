// "My HashPack account approves": which Hedera account is the signed-in person's? Privy says which wallet
// addresses they proved at sign-in (asked server-side with the app secret; the browser's word is not taken).
// The mirror node maps that EVM address to a Hedera account; we accept it only if the account's own key is a
// single ECDSA key whose address IS that address, so the person controls the key the vault will require.
import { PublicKey } from "@hiero-ledger/sdk";
import { mirror } from "@cleanhour/hedera";

const ADDR = /^0x[0-9a-fA-F]{40}$/;

export async function linkedWallets(userId: string, appId: string, secret: string): Promise<string[]> {
  if (!/^did:privy:[A-Za-z0-9]{6,64}$/.test(userId)) throw new Error("bad user id");
  const res = await fetch(`https://auth.privy.io/api/v1/users/${userId}`, {
    headers: { authorization: `Basic ${Buffer.from(`${appId}:${secret}`).toString("base64")}`, "privy-app-id": appId },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Privy user lookup ${res.status}`);
  const u = (await res.json()) as { linked_accounts?: { type?: string; address?: string; chain_type?: string; wallet_client_type?: string }[] };
  return (u.linked_accounts ?? [])
    .filter((a) => a.type === "wallet" && a.chain_type === "ethereum" && a.wallet_client_type !== "privy" && typeof a.address === "string" && ADDR.test(a.address))
    .map((a) => a.address!.toLowerCase());
}

/** The Hedera account behind an EVM address, if its key is exactly that address's ECDSA key. */
export async function hederaAccountFor(address: string): Promise<{ account: string; key: string } | null> {
  if (!ADDR.test(address)) return null;
  const a = await mirror.get<{ account?: string; key?: { _type?: string; key?: string }; deleted?: boolean }>(`/accounts/${address.toLowerCase()}`);
  if (!a?.account || a.deleted || a.key?._type !== "ECDSA_SECP256K1" || !a.key.key || !/^0[23][0-9a-f]{64}$/i.test(a.key.key)) return null;
  const key = PublicKey.fromStringECDSA(a.key.key);
  if (`0x${key.toEvmAddress()}`.toLowerCase() !== address.toLowerCase()) return null;
  return { account: a.account, key: a.key.key.toLowerCase() };
}
