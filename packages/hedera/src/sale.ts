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
import { allowance, nft, waitFor } from "./mirror.ts";
import { audit } from "./audit.ts";
import { loadState } from "./state.ts";
import { fromUnits } from "./money.ts";
import { byteLength } from "./certificate.ts";
import { market } from "./config.ts";

/** Sale bytes are frozen for ONE node, so they fit one HCS message (~600 B base64). */
export const SALE_NODE = new AccountId(3);

export interface SaleTerms {
  serial: number;
  seller: string;
  buyer: string;
  payer: string; // account the USD leaves: dc-lagos-treasury (approved) for spot sales
  priceUnits: bigint;
  offerId: string;
}
export interface SaleIds {
  collection: string;
  usd: string;
}

export class BudgetError extends Error {}
export class OfferMismatch extends Error {}

export const saleMemo = (t: Pick<SaleTerms, "serial" | "offerId">) => {
  const m = `buy:${t.serial}:${t.offerId}`;
  if (byteLength(m) > 100) throw new Error("memo over 100 bytes");
  return m;
};

/** Pure: the exact transaction both sides expect. */
export function buildSaleTx(t: SaleTerms, ids: SaleIds): TransferTransaction {
  if (t.priceUnits <= 0n) throw new Error("price must be > 0");
  return new TransferTransaction()
    .addNftTransfer(new NftId(TokenId.fromString(ids.collection), t.serial), t.seller, t.buyer)
    .addApprovedTokenTransfer(ids.usd, t.payer, -t.priceUnits)
    .addTokenTransfer(ids.usd, t.seller, t.priceUnits)
    .setTransactionId(TransactionId.generate(AccountId.fromString(t.buyer)))
    .setTransactionValidDuration(market.saleValidSeconds) // stale bytes can't be replayed
    .setNodeAccountIds([SALE_NODE])
    .setTransactionMemo(saleMemo(t));
}

const ids = (): SaleIds => ({ collection: collection(), usd: usdToken() });

/** Seller side: frozen, seller-signed bytes to hand to the buyer. */
export async function offerSale(t: SaleTerms): Promise<Uint8Array> {
  const seller = party("seller");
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
  checkSaleLegs(tt, t, ids, true);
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
  if (nfts.length !== 1) fail("expected exactly one NFT leg");
  const n = nfts[0];
  if (n.tokenId.toString() !== ids.collection || n.serialNumber.toString() !== String(t.serial)) fail("wrong certificate");
  if (n.senderAccountId.toString() !== t.seller || n.receiverAccountId.toString() !== t.buyer || n.isApproved) fail("wrong NFT parties");
  const legs = (tt as unknown as { _tokenTransfers: Leg[] })._tokenTransfers;
  if (legs.length !== 2) fail("expected exactly two USD legs");
  const want = [
    { account: t.payer, amount: (-t.priceUnits).toString(), approved: payerApproved },
    { account: t.seller, amount: t.priceUnits.toString(), approved: false },
  ];
  for (const w of want) {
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

export function auditTopic(owner: "issuer" | "seller" | "buyer"): string {
  const t = loadState().topics.audit[owner];
  if (!t) throw new Error(`no ${owner} audit topic (run setup)`);
  return t;
}

/** Buyer side: verify, pre-check on the mirror (refuse if unsure), sign, submit, audit. */
export async function acceptSale(bytes: Uint8Array, t: SaleTerms, extra: Record<string, unknown> = {}): Promise<string> {
  const buyer: Party = party("buyer");
  const i = ids();
  const tx = verifyOffer(bytes, t, i);
  const owner = await waitFor(() => nft(i.collection, t.serial), (n) => n?.owner === t.seller, 5);
  if (owner?.owner !== t.seller) throw new OfferMismatch(`certificate ${t.serial} is not held by the seller`);
  const { remaining } = await allowance(t.payer, t.buyer, i.usd);
  if (remaining < t.priceUnits) {
    await audit(auditTopic("buyer"), buyer, "buyer", "reject", `reject:budget:${t.offerId}`, {
      serial: t.serial,
      price: fromUnits(t.priceUnits),
      remaining: fromUnits(remaining),
      reason: "over budget",
    });
    throw new BudgetError(`over budget: price ${fromUnits(t.priceUnits)} > remaining ${fromUnits(remaining)}`);
  }
  await tx.sign(buyer.key);
  const { txId } = await submitSigned(tx, buyer.client);
  await audit(auditTopic("buyer"), buyer, "buyer", "buy", `buy:${txId}`, {
    serial: t.serial,
    seller: t.seller,
    price: fromUnits(t.priceUnits),
    offerId: t.offerId,
    tx: txId,
    ...extra,
  });
  return txId;
}
