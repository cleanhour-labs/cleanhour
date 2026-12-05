// One-click approval of a signed-up agent's large buy, paid by our operator. prepare: check the schedule is exactly
// the purchase the agent recorded (on the ledger), freeze a ScheduleSign for one node, hand back the hash to sign.
// submit: the signature must come from the vault's owner key, then we add it and submit. Idempotent per schedule.
import { ScheduleSignTransaction, ScheduleId, PublicKey, type Transaction } from "@hiero-ledger/sdk";
import { keccak256, type Hex } from "viem";
import fs from "node:fs";
import { OfferMismatch, agentContext, loadAgent, operator, scheduleStatus, statusOf, verifyScheduledSale, withAgent, fromUnits, link, loadState } from "@cleanhour/hedera";
import { bookFile } from "../../buyer/src/agent.ts";
import { hederaSig, signerKey } from "./keys.ts";

interface Pending {
  tx: ScheduleSignTransaction;
  hash: Hex;
  expires: number;
}
const pending = new Map<string, Pending>(); // scheduleId -> frozen tx (valid ~110 s)
const done = new Map<string, string>(); // scheduleId -> tx id

export class ApproveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Buy = { hour: string; kWh: number; serials: number[]; priceUnits: string; scheduleId?: string; status: string; groups?: { seller: string; serials: number[]; priceUnits: string }[] };

function recorded(name: string, scheduleId: string) {
  const f = bookFile(name);
  const book = fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { buys: Record<string, Buy> }) : { buys: {} };
  const hit = Object.entries(book.buys).find(([, b]) => b.scheduleId === scheduleId);
  if (!hit) throw new ApproveError(404, "not a purchase this agent recorded");
  return { bundle: hit[0], buy: hit[1] };
}

export async function prepare(name: string, scheduleId: string) {
  if (!/^0\.0\.\d{1,12}$/.test(scheduleId)) throw new ApproveError(400, "bad schedule id");
  const r = loadAgent(name);
  if (!r || r.status !== "active") throw new ApproveError(404, "no such agent");
  if (done.has(scheduleId)) return { executed: true, tx: done.get(scheduleId) };
  const { bundle, buy } = recorded(name, scheduleId);
  const status = await scheduleStatus(scheduleId);
  if (status.executed) return { executed: true, at: status.executed };
  const ctx = agentContext(r);
  // The same check `pnpm approve-buy` does: these certificates to the agent, from the vault, at the recorded price.
  await withAgent(ctx, async () => {
    const groups = (buy.groups ?? [{ seller: loadState().accounts.seller!, serials: buy.serials, priceUnits: buy.priceUnits }]).map((g) => ({ seller: g.seller, serials: g.serials, priceUnits: BigInt(g.priceUnits) }));
    await verifyScheduledSale(scheduleId, { groups, buyer: ctx.accounts.buyer, priceUnits: BigInt(buy.priceUnits), ref: bundle });
  }).catch((e) => {
    throw e instanceof OfferMismatch ? new ApproveError(409, `schedule differs from the recorded purchase: ${e.message}`) : e;
  });
  const hit = pending.get(scheduleId);
  if (hit && hit.expires > Date.now()) return { hash: hit.hash, summary: summary(buy, ctx.accounts.vault) };
  const op = operator();
  // Frozen for ONE node, so there is exactly one body for the wallet to sign.
  const probe = new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId)).freezeWith(op.client);
  const tx = new ScheduleSignTransaction().setScheduleId(ScheduleId.fromString(scheduleId)).setNodeAccountIds([probe.nodeAccountIds![0]]).freezeWith(op.client);
  const body = (tx as unknown as { _signedTransactions: { get(i: number): { bodyBytes: Uint8Array } } })._signedTransactions.get(0).bodyBytes;
  const hash = keccak256(body);
  pending.set(scheduleId, { tx, hash, expires: Date.now() + 100_000 });
  return { hash, summary: summary(buy, ctx.accounts.vault) };
}

const summary = (b: Buy, vault: string) => `${b.serials.length} certificate(s), ${b.kWh} kWh for ${b.hour}: ${fromUnits(BigInt(b.priceUnits))} USD from vault ${vault}`;

export async function submit(name: string, scheduleId: string, signature: string) {
  const r = loadAgent(name);
  if (!r || r.status !== "active") throw new ApproveError(404, "no such agent");
  if (done.has(scheduleId)) return { tx: done.get(scheduleId)! };
  const p = pending.get(scheduleId);
  if (!p || p.expires < Date.now()) throw new ApproveError(410, "approval expired: try again");
  recorded(name, scheduleId);
  let key: string;
  try {
    key = await signerKey(p.hash, signature);
  } catch {
    throw new ApproveError(400, "bad signature");
  }
  if (key !== r.approverKey.toLowerCase()) throw new ApproveError(403, "this wallet is not the agent's approver");
  const op = operator();
  const tx: Transaction = p.tx.addSignature(PublicKey.fromStringECDSA(key), hederaSig(signature));
  try {
    const resp = await (await tx.sign(op.key)).execute(op.client);
    await resp.getReceipt(op.client);
    const id = resp.transactionId.toString();
    done.set(scheduleId, id);
    pending.delete(scheduleId);
    console.log(`approved ${scheduleId} for ${name}: ${link.tx(id)}`);
    return { tx: id };
  } catch (e) {
    const s = statusOf(e) ?? "";
    if (s === "SCHEDULE_ALREADY_EXECUTED" || s === "NO_NEW_VALID_SIGNATURES") return { tx: null, note: "already approved" };
    throw e;
  }
}
