// Large buys: scheduled NFT seller->buyer + USD vault->seller. Executes only after the human signs.
import {
  NftId,
  ScheduleCreateTransaction,
  ScheduleDeleteTransaction,
  ScheduleInfoQuery,
  ScheduleSignTransaction,
  Timestamp,
  TokenId,
  TransferTransaction,
  type PrivateKey,
} from "@hiero-ledger/sdk";
import { collection, party, statusOf, usdToken, vaultId } from "./client.ts";
import { get, nft, tokenBalance, waitFor } from "./mirror.ts";
import { addHours, hourLabel, parseHour } from "./time.ts";
import { audit } from "./audit.ts";
import { auditTopic, BudgetError, checkSaleLegs, OfferMismatch, saleMemo, type SaleTerms } from "./sale.ts";
import { fromUnits } from "./money.ts";

const EXPIRY_MS = 24 * 3600 * 1000;

/** Deterministic within an hour (next hour start + 24 h), so an immediate retry is an IDENTICAL schedule. */
export const scheduleExpiry = (now = new Date()) => new Date(parseHour(addHours(hourLabel(now), 1)).getTime() + EXPIRY_MS);

/** A live (not executed, not deleted, not expired) schedule this buyer already created for the same memo. */
async function findLive(payer: string, memo: string): Promise<string | null> {
  const r = await get<{ schedules: { schedule_id: string; memo: string; executed_timestamp: string | null; deleted: boolean; expiration_time: string | null }[] }>(
    `/schedules?account.id=${payer}&order=desc&limit=100`,
  );
  const nowSec = Date.now() / 1000;
  const hit = r?.schedules.find(
    (s) => s.memo === memo && !s.executed_timestamp && !s.deleted && (!s.expiration_time || Number(s.expiration_time) > nowSec),
  );
  return hit?.schedule_id ?? null;
}

export type LargeBuyTerms = Omit<SaleTerms, "payer">;

/** Deterministic: same bundle -> same memo -> Hedera refuses a second identical schedule. */
export const scheduleMemo = saleMemo;

export async function scheduleLargeBuy(t: LargeBuyTerms): Promise<{ scheduleId: string; txId?: string; existing: boolean }> {
  const buyer = party("buyer");
  const col = collection();
  const usd = usdToken();
  const vault = vaultId().toString();
  for (const serial of t.serials) {
    const owner = await waitFor(() => nft(col, serial), (n) => n?.owner === t.seller, 5);
    if (owner?.owner !== t.seller) throw new OfferMismatch(`certificate ${serial} is not held by the seller`);
  }
  const bal = await tokenBalance(vault, usd);
  if (bal < t.priceUnits) throw new BudgetError(`vault holds ${fromUnits(bal)}, needs ${fromUnits(t.priceUnits)}`);

  const live = await findLive(buyer.id.toString(), scheduleMemo(t));
  if (live) return { scheduleId: live, existing: true };

  let inner = new TransferTransaction();
  for (const serial of t.serials) inner = inner.addNftTransfer(new NftId(TokenId.fromString(col), serial), t.seller, t.buyer);
  inner = inner
    .addTokenTransfer(usd, vault, -t.priceUnits)
    .addTokenTransfer(usd, t.seller, t.priceUnits);
  try {
    const resp = await new ScheduleCreateTransaction()
      .setScheduledTransaction(inner)
      .setScheduleMemo(scheduleMemo(t))
      .setAdminKey(buyer.key.publicKey)
      .setExpirationTime(Timestamp.fromDate(scheduleExpiry()))
      .setWaitForExpiry(false)
      .execute(buyer.client); // payer = buyer agent; its key is half of the vault's 2-of-2
    const r = await resp.getReceipt(buyer.client);
    const scheduleId = r.scheduleId!.toString();
    const txId = resp.transactionId.toString();
    await audit(auditTopic("buyer"), buyer, "buyer", "schedule.create", `schedule:${scheduleId}`, {
      serials: t.serials,
      price: fromUnits(t.priceUnits),
      ref: t.ref,
      scheduleId,
      tx: txId,
      note: "above approval threshold: waits for the human signature",
    });
    return { scheduleId, txId, existing: false };
  } catch (e) {
    if (statusOf(e) === "IDENTICAL_SCHEDULE_ALREADY_CREATED") {
      const id = (e as { transactionReceipt?: { scheduleId?: { toString(): string } } }).transactionReceipt?.scheduleId;
      if (id) return { scheduleId: id.toString(), existing: true };
    }
    throw e;
  }
}

const ALREADY = new Set(["NO_NEW_VALID_SIGNATURES", "SCHEDULE_ALREADY_EXECUTED"]);

/**
 * Seller side, before co-signing: the schedule must be exactly the sale of this offer, paid from the vault,
 * not executed, not deleted. Throws OfferMismatch otherwise.
 */
export async function verifyScheduledSale(scheduleId: string, t: LargeBuyTerms): Promise<void> {
  const seller = party("seller");
  const info = await new ScheduleInfoQuery().setScheduleId(scheduleId).execute(seller.client);
  if (info.executed || info.deleted) throw new OfferMismatch(`schedule ${scheduleId} is already executed or deleted`);
  if (info.scheduleMemo !== scheduleMemo(t)) throw new OfferMismatch("schedule memo differs from the offer");
  const inner = info.scheduledTransaction;
  if (!(inner instanceof TransferTransaction)) throw new OfferMismatch("scheduled transaction is not a transfer");
  checkSaleLegs(inner, { ...t, payer: vaultId().toString() }, { collection: collection(), usd: usdToken() }, false);
}

/** Seller agrees to the scheduled sale (signs as the NFT sender). */
export async function sellerCosign(scheduleId: string): Promise<string | null> {
  const seller = party("seller");
  try {
    const resp = await new ScheduleSignTransaction().setScheduleId(scheduleId).execute(seller.client);
    await resp.getReceipt(seller.client);
    const txId = resp.transactionId.toString();
    await audit(auditTopic("seller"), seller, "seller", "schedule.cosign", `cosign:${scheduleId}`, { scheduleId, tx: txId });
    return txId;
  } catch (e) {
    if (ALREADY.has(statusOf(e) ?? "")) return null;
    throw e;
  }
}

/** The human's signature. Fee paid by the buyer agent; the human key only signs. */
export async function approve(scheduleId: string, humanKey: PrivateKey): Promise<string | null> {
  const buyer = party("buyer");
  try {
    const tx = await new ScheduleSignTransaction().setScheduleId(scheduleId).freezeWith(buyer.client).sign(humanKey);
    const resp = await tx.execute(buyer.client);
    await resp.getReceipt(buyer.client);
    const txId = resp.transactionId.toString();
    await audit(auditTopic("buyer"), buyer, "buyer", "schedule.approved", `approved:${scheduleId}`, { scheduleId, tx: txId, by: "human" });
    return txId;
  } catch (e) {
    if (ALREADY.has(statusOf(e) ?? "")) return null;
    throw e;
  }
}

/** Cancel a pending schedule (admin key = buyer agent). */
export async function cancelSchedule(scheduleId: string): Promise<string> {
  const buyer = party("buyer");
  const resp = await new ScheduleDeleteTransaction().setScheduleId(scheduleId).execute(buyer.client);
  await resp.getReceipt(buyer.client);
  const txId = resp.transactionId.toString();
  await audit(auditTopic("buyer"), buyer, "buyer", "schedule.cancel", `cancel:${scheduleId}`, { scheduleId, tx: txId });
  return txId;
}

export async function scheduleStatus(scheduleId: string) {
  const buyer = party("buyer");
  const info = await new ScheduleInfoQuery().setScheduleId(scheduleId).execute(buyer.client);
  return {
    executed: info.executed ? info.executed.toDate().toISOString() : null,
    deleted: info.deleted ? info.deleted.toDate().toISOString() : null,
    expires: info.expirationTime?.toDate().toISOString() ?? null,
    memo: info.scheduleMemo,
    scheduledTxId: info.scheduledTransactionId?.toString() ?? null,
  };
}
