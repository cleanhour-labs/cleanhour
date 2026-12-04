// Spot sale: ONE TransferTransaction, NFT seller->buyer + USD treasury->seller (approved), signed by both.
// The seller freezes it with a buyer-paid TransactionId; the buyer checks every leg before signing.
import {
  AccountId,
  NftId,
  TokenId,
  Transaction,
  TransactionId,
  TransactionReceiptQuery,
  TransferTransaction,
  type Client,
  type TransactionReceipt,
} from "@hiero-ledger/sdk";
import { collection, party, statusOf, usdToken, type Party } from "./client.ts";
import { allowance, nft, tokenBalance, waitFor } from "./mirror.ts";
import { audit } from "./audit.ts";
import { loadState } from "./state.ts";
import { fromUnits } from "./money.ts";
import { byteLength } from "./certificate.ts";
import { hts, market } from "./config.ts";

/** Sale bytes are frozen for ONE node, so they fit one HCS message (~600 B base64). */
export const SALE_NODE = new AccountId(3);

export interface SaleTerms {
  serials: number[]; // all certificates of one hour's purchase, <= 10 (HTS NFT transfers per tx)
  seller: string;
  buyer: string;
  payer: string; // account the USD leaves: dc-lagos-treasury (approved) for spot sales
  priceUnits: bigint; // total for the bundle
  ref: string; // bundle id (or a test reference); goes in the memo
}
export interface SaleIds {
  collection: string;
  usd: string;
}

export class BudgetError extends Error {}
export class OfferMismatch extends Error {}

export const saleMemo = (t: Pick<SaleTerms, "ref">) => {
  const m = `buy:${t.ref}`;
  if (byteLength(m) > 100) throw new Error("memo over 100 bytes");
  return m;
};

/** Pure: the exact transaction both sides expect. */
export function buildSaleTx(t: SaleTerms, ids: SaleIds): TransferTransaction {
  if (t.priceUnits <= 0n) throw new Error("price must be > 0");
  if (!t.serials.length || t.serials.length > hts.maxNftTransfersPerTx) throw new Error(`a sale carries 1..${hts.maxNftTransfersPerTx} certificates`);
  let tx = new TransferTransaction();
  for (const serial of t.serials) tx = tx.addNftTransfer(new NftId(TokenId.fromString(ids.collection), serial), t.seller, t.buyer);
  // The payer leg spends an allowance when someone else pays (treasury → buyer); a buyer paying from its own
  // balance (the battery) is a plain transfer it signs itself.
  tx = t.payer === t.buyer ? tx.addTokenTransfer(ids.usd, t.payer, -t.priceUnits) : tx.addApprovedTokenTransfer(ids.usd, t.payer, -t.priceUnits);
  return tx
    .addTokenTransfer(ids.usd, t.seller, t.priceUnits)
    .setTransactionId(TransactionId.generate(AccountId.fromString(t.buyer)))
    .setTransactionValidDuration(market.saleValidSeconds) // stale bytes can't be replayed
    .setNodeAccountIds([SALE_NODE])
    .setTransactionMemo(saleMemo(t));
}

const ids = (): SaleIds => ({ collection: collection(), usd: usdToken() });

/** Seller side: frozen, seller-signed bytes to hand to the buyer. */
export async function offerSale(t: SaleTerms, as: Party = party("seller")): Promise<Uint8Array> {
  const seller = as;
  const tx = buildSaleTx(t, ids()).freezeWith(seller.client);
  await tx.sign(seller.key);
  return tx.toBytes();
}

type Leg = { tokenId: { toString(): string }; accountId: { toString(): string }; amount: { toString(): string }; isApproved: boolean };
type NftLeg = { tokenId: { toString(): string }; senderAccountId: { toString(): string }; receiverAccountId: { toString(): string }; serialNumber: { toString(): string }; isApproved: boolean };

/** Buyer side, pure: decode the bytes and refuse anything that is not exactly the expected sale. */
export function verifyOffer(bytes: Uint8Array, t: SaleTerms, ids: SaleIds, now = new Date()): TransferTransaction {
  const tx = Transaction.fromBytes(bytes);
  const fail = (why: string) => {
    throw new OfferMismatch(`offer refused: ${why}`);
  };
  if (!(tx instanceof TransferTransaction)) fail("not a transfer");
  const tt = tx as TransferTransaction;
  if (tt.transactionId?.accountId?.toString() !== t.buyer) fail("payer is not the buyer");
  if (tt.transactionMemo !== saleMemo(t)) fail("memo differs");
  const start = tt.transactionId?.validStart?.toDate().getTime() ?? 0;
  const validSec = tt.transactionValidDuration;
  if (validSec > market.saleValidSeconds) fail(`valid for ${validSec} s, more than ${market.saleValidSeconds} s`);
  if (start + validSec * 1000 <= now.getTime()) fail("expired");
  if (start > now.getTime() + 30_000) fail("valid start in the future");
  checkSaleLegs(tt, t, ids, t.payer !== t.buyer);
  return tt;
}


/**
 * The legs of a sale, exactly: one NFT (seller -> buyer, not approved) and two USD legs
 * (payer -price, seller +price). `payerApproved`: spot sales spend the treasury's allowance; scheduled
 * sales spend the vault directly. No HBAR legs. Throws OfferMismatch on any difference.
 */
export function checkSaleLegs(tt: TransferTransaction, t: SaleTerms, ids: SaleIds, payerApproved: boolean) {
  const fail = (why: string) => {
    throw new OfferMismatch(`offer refused: ${why}`);
  };
  if (tt.hbarTransfersList.length) fail("unexpected HBAR leg");
  const nfts = (tt as unknown as { _nftTransfers: NftLeg[] })._nftTransfers;
  if (nfts.length !== t.serials.length) fail(`expected exactly ${t.serials.length} NFT legs`);
  const want = new Set(t.serials.map(String));
  for (const n of nfts) {
    if (n.tokenId.toString() !== ids.collection || !want.delete(n.serialNumber.toString())) fail("wrong certificate");
    if (n.senderAccountId.toString() !== t.seller || n.receiverAccountId.toString() !== t.buyer || n.isApproved) fail("wrong NFT parties");
  }
  const legs = (tt as unknown as { _tokenTransfers: Leg[] })._tokenTransfers;
  if (legs.length !== 2) fail("expected exactly two USD legs");
  const usdWant = [
    { account: t.payer, amount: (-t.priceUnits).toString(), approved: payerApproved },
    { account: t.seller, amount: t.priceUnits.toString(), approved: false },
  ];
  for (const w of usdWant) {
    const leg = legs.find((l) => l.accountId.toString() === w.account);
    if (!leg || leg.tokenId.toString() !== ids.usd || leg.amount.toString() !== w.amount || leg.isApproved !== w.approved)
      fail(`USD leg for ${w.account} differs`);
  }
}

/** Submit signed bytes; a retry resubmits the SAME tx (same TransactionId), so it can never pay twice. */
export async function submitSigned(tx: Transaction, client: Client): Promise<{ txId: string; receipt: TransactionReceipt }> {
  const txId = tx.transactionId!;
  for (let attempt = 0; ; attempt++) {
    try {
      const resp = await tx.execute(client);
      return { txId: txId.toString(), receipt: await resp.getReceipt(client) };
    } catch (e) {
      const s = statusOf(e);
      if (s === "DUPLICATE_TRANSACTION") {
        const receipt = await new TransactionReceiptQuery().setTransactionId(txId).execute(client);
        return { txId: txId.toString(), receipt };
      }
      if (s || attempt >= 2) throw e; // a real status is final; only transport errors are retried
    }
  }
}

export function auditTopic(owner: "issuer" | "seller" | "buyer" | "battery"): string {
  const t = loadState().topics.audit[owner];
  if (!t) throw new Error(`no ${owner} audit topic (run setup)`);
  return t;
}

/** Buyer side: verify, pre-check on the mirror (refuse if unsure), sign, submit, audit. */
export async function acceptSale(bytes: Uint8Array, t: SaleTerms, extra: Record<string, unknown> = {}, as: Party = party("buyer"), topic = auditTopic("buyer")): Promise<string> {
  const buyer: Party = as;
  const i = ids();
  const tx = verifyOffer(bytes, t, i);
  for (const serial of t.serials) {
    const owner = await waitFor(() => nft(i.collection, serial), (n) => n?.owner === t.seller, 5);
    if (owner?.owner !== t.seller) throw new OfferMismatch(`certificate ${serial} is not held by the seller`);
  }
  const remaining = t.payer === t.buyer ? await tokenBalance(t.payer, i.usd) : (await allowance(t.payer, t.buyer, i.usd)).remaining;
  if (remaining < t.priceUnits) {
    await audit(topic, buyer, as.role, "reject", `reject:budget:${t.ref}`, {
      serials: t.serials,
      price: fromUnits(t.priceUnits),
      remaining: fromUnits(remaining),
      reason: "over budget",
    });
    throw new BudgetError(`over budget: price ${fromUnits(t.priceUnits)} > remaining ${fromUnits(remaining)}`);
  }
  await tx.sign(buyer.key);
  const { txId } = await submitSigned(tx, buyer.client);
  await audit(topic, buyer, as.role, "buy", `buy:${txId}`, {
    serials: t.serials,
    seller: t.seller,
    price: fromUnits(t.priceUnits),
    ref: t.ref,
    tx: txId,
    ...extra,
  });
  return txId;
}
