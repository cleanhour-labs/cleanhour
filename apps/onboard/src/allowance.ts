// The owner changes or stops an owner-funded agent's spending limit: a USDC allowance from the owner's own account to
// the agent. We build the transaction with the owner as payer; their wallet (HashPack) signs and submits it; then we
// check the receipt by the id WE stored, never the browser's word. Owner and spender come from the agent record only.
import { AccountAllowanceApproveTransaction, AccountId } from "@hiero-ledger/sdk";
import { audit, agentKey, fromUnits, link, loadAgent, makeClient, mirror, saveAgent, usdToken, type AgentRecord } from "@cleanhour/hedera";
import { VALID_SECONDS, ageSec, allowanceUnits, frozenFor, receiptOf } from "./owner-join.ts";

export class AllowanceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_DAYS = 30;
export const DAY_CHOICES = [0, 3, 7, 14, 30] as const;

/** A whole number of days, 0 (stop spending) to MAX_DAYS. */
export function parseDays(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX_DAYS) throw new AllowanceError(400, `days: a whole number from 0 (stop) to ${MAX_DAYS}`);
  return v;
}

/** "21.000000" -> "21.00" (allowances are whole cents). */
export const cents = (units: bigint) => fromUnits(units).slice(0, -4);

/** Owner-custody agent of this owner, fully created. Returns who allows (owner account) and who spends (agent). */
export function allowanceParties(r: AgentRecord | null, owner: string): { owner: string; spender: string; record: AgentRecord } {
  if (!r || r.status !== "active") throw new AllowanceError(404, "no such agent");
  if (r.owner !== owner) throw new AllowanceError(403, "only the agent's owner can change its spending limit");
  if (r.custody !== "owner") throw new AllowanceError(400, "this agent spends test money from its own treasury: there is no wallet allowance to change");
  if (!r.accounts.treasury || !r.accounts.buyer || !r.auditTopic) throw new AllowanceError(409, "the agent is not fully set up yet");
  return { owner: r.accounts.treasury, spender: r.accounts.buyer, record: r };
}

/** The live allowance on the ledger (mirror) and the USD each choice of days would set. */
export async function current(r: AgentRecord, usdPerNgn: number) {
  const a = await mirror.allowance(r.accounts.treasury!, r.accounts.buyer!, usdToken());
  return {
    owner: r.accounts.treasury,
    spender: r.accounts.buyer,
    granted: fromUnits(a.granted),
    remaining: fromUnits(a.remaining),
    set: r.allowance ? { usd: r.allowance.usd, days: r.allowance.days, tx: r.allowance.tx, at: r.allowance.at } : undefined,
    choices: DAY_CHOICES.map((days) => ({ days, usd: cents(allowanceUnits(r.rules, usdPerNgn, days)) })),
  };
}

/** Build the allowance change for the owner's wallet to sign. One waiting change at a time. */
export function prepareChange(name: string, ownerHashed: string, days: number, usdPerNgn: number) {
  const { owner, spender, record: r } = allowanceParties(loadAgent(name), ownerHashed);
  const p = r.allowance?.pending;
  if (p && ageSec(p.tx) < VALID_SECONDS) throw new AllowanceError(409, "a change is waiting for your wallet: finish it, or try again in 2 minutes");
  const units = allowanceUnits(r.rules, usdPerNgn, days);
  const { tx, id } = frozenFor(new AccountAllowanceApproveTransaction().approveTokenAllowance(usdToken(), owner, spender, Number(units)), owner);
  const usd = cents(units);
  r.allowance = { ...(r.allowance ?? { usd: "", days: -1, tx: "", at: "" }), pending: { tx: id, usd, days } };
  saveAgent(r);
  const summary = days === 0 ? `Stop ${name} spending: set its USDC allowance from your account ${owner} to 0.` : `Let ${name} spend up to ${usd} USDC from your account ${owner} (${days} days of your budget). This replaces the current limit.`;
  return { bytes: Buffer.from(tx.toBytes()).toString("base64"), summary, payer: owner, usd, days };
}

/** After the wallet submitted: check our stored transaction's receipt, record it, audit it (the agent pays). */
export async function confirmChange(name: string, ownerHashed: string, log: (s: string) => void = console.log) {
  const { record: r } = allowanceParties(loadAgent(name), ownerHashed);
  const p = r.allowance?.pending;
  if (!p) {
    if (r.allowance?.tx) return { ok: true, usd: r.allowance.usd, days: r.allowance.days, tx: r.allowance.tx };
    throw new AllowanceError(404, "no change is waiting");
  }
  const rc = await receiptOf(p.tx);
  if (!rc) {
    if (ageSec(p.tx) < VALID_SECONDS + 10) throw new AllowanceError(409, "not on the ledger yet: try again in a few seconds");
    delete r.allowance!.pending;
    saveAgent(r);
    throw new AllowanceError(410, "it expired without being signed: start again");
  }
  if (rc.status !== "SUCCESS") {
    delete r.allowance!.pending;
    saveAgent(r);
    throw new AllowanceError(400, `the network refused it (${rc.status}): nothing changed`);
  }
  r.allowance = { usd: p.usd, days: p.days, tx: p.tx, at: new Date().toISOString() };
  saveAgent(r);
  log(`  ${name} spending limit set to ${p.usd} (${p.days} days) by its owner ${link.tx(p.tx)}`);
  try {
    const id = AccountId.fromString(r.accounts.buyer!);
    const key = agentKey(name, "buyer");
    await audit(r.auditTopic!, { role: "buyer", id, key, client: makeClient(id, key) }, name, "allowance.changed", `allowance:${p.tx}`, { usd: p.usd, days: p.days, tx: p.tx });
  } catch (e) {
    log(`  ${name} allowance ${p.tx}: audit entry failed: ${(e as Error).message}`); // the change is on the ledger either way
  }
  return { ok: true, usd: p.usd, days: p.days, tx: p.tx };
}
