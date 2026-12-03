// Retirement = buyer returns the certificate to the issuer treasury with the claim in the memo, then the issuer burns it.
// Each step checks on-chain state first, so a rerun resumes where it stopped.
import { NftId, TokenBurnTransaction, TokenId, TransferTransaction } from "@hiero-ledger/sdk";
import { collection, party } from "./client.ts";
import { nft, waitFor } from "./mirror.ts";
import { audit } from "./audit.ts";
import { auditTopic } from "./sale.ts";
import { byteLength, ledger } from "./certificate.ts";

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
    const resp = await new TransferTransaction()
      .addNftTransfer(new NftId(TokenId.fromString(col), serial), buyer.id, issuer.id)
      .setTransactionMemo(memo)
      .execute(buyer.client);
    await resp.getReceipt(buyer.client);
    returnTx = resp.transactionId.toString();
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
