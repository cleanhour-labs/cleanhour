// Retirement = buyer returns the certificate to the issuer treasury with the claim in the memo, then the issuer burns it.
// Each step checks on-chain state first, so a rerun resumes where it stopped.
import { TokenBurnTransaction } from "@hiero-ledger/sdk";
import { kit } from "./agentkit.ts";
import { collection, party } from "./client.ts";
import { nft, waitFor } from "./mirror.ts";
import { audit } from "./audit.ts";
import { auditTopic } from "./sale.ts";
import { byteLength, ledger } from "./certificate.ts";

/** The buyer returns certificates to the issuer with the claim memo: a Hedera Agent Kit tool, audited by its hook. */
async function returnToIssuer(serials: number[], memo: string): Promise<string> {
  const buyer = party("buyer");
  const issuer = party("issuer");
  return kit(buyer, "transfer_non_fungible_token_tool", {
    tokenId: collection(),
    recipients: serials.map((serialNumber) => ({ recipientId: issuer.id.toString(), serialNumber })),
    transactionMemo: memo,
  }, auditTopic("buyer"));
}

export async function retire(serial: number, claimText: string): Promise<{ returnTx?: string; burnTx?: string; already: boolean }> {
  const buyer = party("buyer");
  const issuer = party("issuer");
  const col = collection();
  const memo = `retire:${serial}:${claimText}`;
  if (byteLength(memo) > 100) throw new Error(`retire memo is ${byteLength(memo)} bytes, max 100`);

  const n = await nft(col, serial);
  if (!n) throw new Error(`certificate ${serial} not found`);
  if (n.deleted) return { already: true };

  let returnTx: string | undefined;
  if (n.owner === buyer.id.toString()) {
    returnTx = await returnToIssuer([serial], memo);
    await audit(auditTopic("buyer"), buyer, "buyer", "retire.return", `retire:${serial}`, { serial, claim: claimText, tx: returnTx });
  } else if (n.owner === issuer.id.toString()) {
    // Only burn a certificate that was delivered (and so came back), never a freshly minted one.
    const delivered = Object.values(await ledger()).some((e) => e.serial === serial && e.status === "delivered");
    if (!delivered) throw new Error(`certificate ${serial} was never delivered; refusing to burn`);
  } else {
    throw new Error(`certificate ${serial} is held by ${n.owner}, not the buyer`);
  }

  const resp = await new TokenBurnTransaction().setTokenId(col).setSerials([serial]).execute(issuer.client);
  await resp.getReceipt(issuer.client);
  const burnTx = resp.transactionId.toString();
  await audit(auditTopic("issuer"), issuer, "issuer", "burn", `burn:${serial}`, { serial, tx: burnTx });
  await waitFor(() => nft(col, serial), (x) => x?.deleted === true);
  await audit(auditTopic("buyer"), buyer, "buyer", "retire.burned", `retired:${serial}`, { serial, burnTx });
  return { returnTx, burnTx, already: false };
}

/**
 * Retire one hour's certificates together (<= 10): ONE return transfer with the claim memo, then ONE burn.
 * Resumes like retire(): certificates already back with the issuer are only burned; burned ones are skipped.
 */
export async function retireMany(serials: number[], claimText: string): Promise<{ returnTx?: string; burnTx?: string; burned: number[] }> {
  const buyer = party("buyer");
  const issuer = party("issuer");
  const col = collection();
  if (!serials.length || serials.length > 10) throw new Error("retire 1..10 certificates at a time");
  const memo = `retire:${serials[0]}+${serials.length}:${claimText}`;
  if (byteLength(memo) > 100) throw new Error(`retire memo is ${byteLength(memo)} bytes, max 100`);
  // Right after a purchase the mirror can still show the seller as owner (2-4 s lag): wait until it shows
  // the buyer (or the issuer / burned, on a resumed run) before deciding anything.
  const settled = (o: { owner: string | null; deleted: boolean } | null) =>
    !!o && (o.deleted || o.owner === buyer.id.toString() || o.owner === issuer.id.toString());
  const state = await Promise.all(serials.map(async (s) => ({ s, n: await waitFor(() => nft(col, s), settled, 10) })));
  const toReturn = state.filter((x) => x.n && !x.n.deleted && x.n.owner === buyer.id.toString()).map((x) => x.s);
  const atIssuer = state.filter((x) => x.n && !x.n.deleted && x.n.owner === issuer.id.toString()).map((x) => x.s);
  const elsewhere = state.filter((x) => x.n && !x.n.deleted && x.n.owner !== buyer.id.toString() && x.n.owner !== issuer.id.toString());
  if (elsewhere.length) throw new Error(`certificates ${elsewhere.map((x) => x.s).join(",")} are not held by the buyer`);
  let returnTx: string | undefined;
  if (toReturn.length) {
    returnTx = await returnToIssuer(toReturn, memo);
    await audit(auditTopic("buyer"), buyer, "buyer", "retire.return", `retire:${toReturn.join(",")}`, { serials: toReturn, claim: claimText, tx: returnTx });
  }
  if (atIssuer.length) {
    const l = await ledger();
    for (const s of atIssuer) if (!Object.values(l).some((e) => e.serial === s && e.status === "delivered")) throw new Error(`certificate ${s} was never delivered; refusing to burn`);
  }
  const burn = [...toReturn, ...atIssuer];
  if (!burn.length) return { burned: [] };
  const resp = await new TokenBurnTransaction().setTokenId(col).setSerials(burn).execute(issuer.client);
  await resp.getReceipt(issuer.client);
  const burnTx = resp.transactionId.toString();
  await audit(auditTopic("issuer"), issuer, "issuer", "burn", `burn:${burn.join(",")}`, { serials: burn, tx: burnTx });
  await audit(auditTopic("buyer"), buyer, "buyer", "retire.burned", `retired:${burn.join(",")}`, { serials: burn, claim: claimText, burnTx });
  return { returnTx, burnTx, burned: burn };
}
