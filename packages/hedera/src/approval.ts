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
import { auditTopic, BudgetError, OfferMismatch, saleMemo } from "./sale.ts";
import type { Party } from "./client.ts";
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

/** One seller's part of a large buy. */
export interface ScheduledGroup {
  seller: string;
  serials: number[];
  priceUnits: bigint;
}
/** A large buy: one hour's certificates, possibly from several sellers (e.g. wind + storage), paid from the vault. */
export type LargeBuyTerms = { buyer: string; priceUnits: bigint; ref: string } & ({ groups: ScheduledGroup[] } | { seller: string; serials: number[] });
export const groupsOf = (t: LargeBuyTerms): ScheduledGroup[] => ("groups" in t ? t.groups : [{ seller: t.seller, serials: t.serials, priceUnits: t.priceUnits }]);

type UsdLeg = { tokenId: { toString(): string }; accountId: { toString(): string }; amount: { toString(): string }; isApproved: boolean };
type NftLeg2 = { tokenId: { toString(): string }; senderAccountId: { toString(): string }; receiverAccountId: { toString(): string }; serialNumber: { toString(): string }; isApproved: boolean };
const legsOf = (tt: TransferTransaction) => ({
  nfts: (tt as unknown as { _nftTransfers: NftLeg2[] })._nftTransfers,
  usd: (tt as unknown as { _tokenTransfers: UsdLeg[] })._tokenTransfers,
});

/** Exactly this large buy: every group's certificates to the buyer, the vault pays the total, each seller its price. Pure. */
export function checkScheduledLegs(tt: TransferTransaction, t: LargeBuyTerms, vault: string, ids: { collection: string; usd: string }) {
  const fail = (why: string) => {
    throw new OfferMismatch(`schedule refused: ${why}`);
  };
  const groups = groupsOf(t);
  if (tt.hbarTransfersList.length) fail("unexpected HBAR leg");
  const { nfts, usd } = legsOf(tt);
  const want = new Map(groups.flatMap((g) => g.serials.map((s) => [String(s), g.seller] as const)));
  if (nfts.length !== want.size) fail(`expected exactly ${want.size} NFT legs`);
  for (const n of nfts) {
    const seller = want.get(n.serialNumber.toString());
    if (n.tokenId.toString() !== ids.collection || !seller) fail("wrong certificate");
    if (n.senderAccountId.toString() !== seller || n.receiverAccountId.toString() !== t.buyer || n.isApproved) fail("wrong NFT parties");
    want.delete(n.serialNumber.toString());
  }
  const total = groups.reduce((a, g) => a + g.priceUnits, 0n);
  if (total !== t.priceUnits) fail("group prices don't add up to the total");
  const expect = new Map<string, bigint>([[vault, -total]]);
  for (const g of groups) expect.set(g.seller, (expect.get(g.seller) ?? 0n) + g.priceUnits);
  if (usd.length !== expect.size) fail(`expected exactly ${expect.size} USD legs`);
  for (const l of usd) {
    if (l.tokenId.toString() !== ids.usd || l.isApproved || expect.get(l.accountId.toString())?.toString() !== l.amount.toString()) fail(`USD leg for ${l.accountId} differs`);
  }
}

/**
 * One seller's check before co-signing a possibly multi-seller schedule: every leg that debits `me` is one of my
 * certificates going to the buyer, I receive exactly my price in the USD token, and nothing else leaves my account.
 * (Other parties' legs need their own signatures.) Pure.
 */
export function checkMyScheduledLegs(tt: TransferTransaction, me: ScheduledGroup, buyer: string, ids: { collection: string; usd: string }) {
  const fail = (why: string) => {
    throw new OfferMismatch(`schedule refused: ${why}`);
  };
  if (tt.hbarTransfersList.some((h) => h.accountId.toString() === me.seller && h.amount.toTinybars().isNegative())) fail("HBAR would leave my account");
  const { nfts, usd } = legsOf(tt);
  const mine = nfts.filter((n) => n.senderAccountId.toString() === me.seller);
  const want = new Set(me.serials.map(String));
  if (mine.length !== want.size) fail(`expected exactly my ${want.size} certificates`);
  for (const n of mine) {
    if (n.tokenId.toString() !== ids.collection || !want.delete(n.serialNumber.toString()) || n.receiverAccountId.toString() !== buyer || n.isApproved) fail("my certificate legs differ");
  }
  const myUsd = usd.filter((l) => l.accountId.toString() === me.seller);
  const credit = myUsd.reduce((a, l) => a + BigInt(l.amount.toString()), 0n);
  if (myUsd.some((l) => l.tokenId.toString() !== ids.usd || BigInt(l.amount.toString()) < 0n) || credit !== me.priceUnits) fail("my payment differs");
}

/** Deterministic: same bundle -> same memo -> Hedera refuses a second identical schedule. */
export const scheduleMemo = saleMemo;

export async function scheduleLargeBuy(t: LargeBuyTerms): Promise<{ scheduleId: string; txId?: string; existing: boolean }> {
  const buyer = party("buyer");
  const col = collection();
  const usd = usdToken();
  const vault = vaultId().toString();
  const groups = groupsOf(t);
  for (const g of groups)
    for (const serial of g.serials) {
      const owner = await waitFor(() => nft(col, serial), (n) => n?.owner === g.seller, 5);
      if (owner?.owner !== g.seller) throw new OfferMismatch(`certificate ${serial} is not held by ${g.seller}`);
    }
  const bal = await tokenBalance(vault, usd);
  if (bal < t.priceUnits) throw new BudgetError(`vault holds ${fromUnits(bal)}, needs ${fromUnits(t.priceUnits)}`);

  const live = await findLive(buyer.id.toString(), scheduleMemo(t));
  if (live) return { scheduleId: live, existing: true };

  let inner = new TransferTransaction();
  for (const g of groups) for (const serial of g.serials) inner = inner.addNftTransfer(new NftId(TokenId.fromString(col), serial), g.seller, t.buyer);
  inner = inner.addTokenTransfer(usd, vault, -t.priceUnits);
  for (const g of groups) inner = inner.addTokenTransfer(usd, g.seller, g.priceUnits);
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
      serials: groups.flatMap((g) => g.serials),
      sellers: groups.map((g) => g.seller),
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
async function scheduledTransfer(scheduleId: string, ref: string, as: Party) {
  const info = await new ScheduleInfoQuery().setScheduleId(scheduleId).execute(as.client);
  if (info.executed || info.deleted) throw new OfferMismatch(`schedule ${scheduleId} is already executed or deleted`);
  if (info.scheduleMemo !== scheduleMemo({ ref })) throw new OfferMismatch("schedule memo differs from the offer");
  const inner = info.scheduledTransaction;
  if (!(inner instanceof TransferTransaction)) throw new OfferMismatch("scheduled transaction is not a transfer");
  return inner;
}

/** Full check of a large buy (used before the human signs): exactly these groups, paid from the vault. */
export async function verifyScheduledSale(scheduleId: string, t: LargeBuyTerms): Promise<void> {
  const inner = await scheduledTransfer(scheduleId, t.ref, party("buyer"));
  checkScheduledLegs(inner, t, vaultId().toString(), { collection: collection(), usd: usdToken() });
}

/** A seller's check before co-signing: its own legs only (a schedule may include other sellers' certificates). */
export async function verifyMyScheduledLegs(scheduleId: string, ref: string, me: ScheduledGroup, buyer: string, as: Party): Promise<void> {
  const inner = await scheduledTransfer(scheduleId, ref, as);
  checkMyScheduledLegs(inner, me, buyer, { collection: collection(), usd: usdToken() });
}

/** Seller agrees to the scheduled sale (signs as the NFT sender). */
export async function sellerCosign(scheduleId: string, as: Party = party("seller")): Promise<string | null> {
  const seller = as;
  try {
    const resp = await new ScheduleSignTransaction().setScheduleId(scheduleId).execute(seller.client);
    await resp.getReceipt(seller.client);
    const txId = resp.transactionId.toString();
    await audit(auditTopic(as.role === "battery" ? "battery" : "seller"), seller, as.role, "schedule.cosign", `cosign:${scheduleId}`, { scheduleId, tx: txId });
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
