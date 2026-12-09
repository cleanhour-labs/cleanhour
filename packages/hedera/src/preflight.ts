// HBAR pre-flight: estimate what a run will spend in fees and refuse to start if an account is short.
import { AccountId, Hbar, TransferTransaction } from "@hiero-ledger/sdk";
import { cfg, hbarCost } from "./config.ts";
import { loadState, type AgentRole } from "./state.ts";
import { get } from "./mirror.ts";
import { operator } from "./client.ts";

export interface RunPlan {
  certs: number; // expected mints (issuer pays ~0.45 HBAR each)
  messages: number; // seller topic messages: readings + audit entries
  settles: number; // x402 settlements (paid by the facilitator's fee payer)
}

/** HBAR each account needs for the plan, margin included. `ownFacilitator`: our fee payer settles. */
export function hbarNeeds(plan: RunPlan, ownFacilitator: boolean): Partial<Record<AgentRole, number>> {
  const m = hbarCost.margin;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const needs: Partial<Record<AgentRole, number>> = {
    issuer: r2(plan.certs * hbarCost.certificate * m),
    seller: r2(plan.messages * hbarCost.topicMessage * m),
  };
  if (ownFacilitator) needs.facilitator = r2(plan.settles * hbarCost.settle * m);
  return needs;
}

/** Compare needs with mirror balances. Returns one line per short account (empty = good to go). */
export async function hbarShortfalls(needs: Partial<Record<AgentRole, number>>): Promise<string[]> {
  const st = loadState();
  const short: string[] = [];
  for (const [role, need] of Object.entries(needs) as [AgentRole, number][]) {
    if (!need) continue;
    const id = st.accounts[role];
    if (!id) {
      short.push(`${role}: no account in state`);
      continue;
    }
    const r = await get<{ balance: { balance: number } }>(`/accounts/${id}`);
    if (!r) throw new Error(`mirror: no balance for ${role} ${id}`);
    const have = r.balance.balance / 1e8;
    if (have < need) short.push(`${role} ${id}: has ${have.toFixed(2)} HBAR, run needs ~${need}`);
  }
  return short;
}

/** Test money only (cfg.refillFromOperator): the operator keeps this much for itself; one refill sends at most REFILL_MAX. */
export const OPERATOR_FLOOR_HBAR = 5;
export const REFILL_MIN_HBAR = 20;
export const REFILL_MAX_HBAR = 60;

/** How much the operator sends a short account (0 = can't help). Pure. */
export function refillAmount(have: number, need: number, operatorHas: number): number {
  if (have >= need) return 0;
  const want = Math.min(REFILL_MAX_HBAR, Math.max(REFILL_MIN_HBAR, Math.ceil(need - have) + REFILL_MIN_HBAR));
  const can = Math.floor(operatorHas - OPERATOR_FLOOR_HBAR);
  const send = Math.min(want, can);
  return have + send >= need ? send : 0;
}

/**
 * Test money only: top up every short account from the operator, so a long run never stalls on test HBAR.
 * Returns the roles it refilled (trust the receipt: the mirror lags a few seconds behind it).
 */
export async function refillShort(needs: Partial<Record<AgentRole, number>>, log: (s: string) => void = console.log): Promise<AgentRole[]> {
  if (!cfg.refillFromOperator) return [];
  const st = loadState();
  const op = operator();
  const opBal = await get<{ balance: { balance: number } }>(`/accounts/${op.id.toString()}`);
  let opHas = (opBal?.balance.balance ?? 0) / 1e8;
  const done: AgentRole[] = [];
  for (const [role, need] of Object.entries(needs) as [AgentRole, number][]) {
    const id = need ? st.accounts[role] : undefined;
    if (!id) continue;
    const r = await get<{ balance: { balance: number } }>(`/accounts/${id}`);
    const have = (r?.balance.balance ?? 0) / 1e8;
    const send = refillAmount(have, need, opHas);
    if (!send) {
      if (have < need) log(`refill: ${role} ${id} short (${have.toFixed(2)} < ${need}) and the operator has only ${opHas.toFixed(2)} HBAR: refill the operator from the faucet`);
      continue;
    }
    const resp = await new TransferTransaction().addHbarTransfer(op.id, new Hbar(-send)).addHbarTransfer(AccountId.fromString(id), new Hbar(send)).setTransactionMemo(`refill ${role}`).execute(op.client);
    await resp.getReceipt(op.client);
    opHas -= send;
    done.push(role);
    log(`refill: operator sent ${send} HBAR to ${role} ${id} (${resp.transactionId.toString()}); operator has ~${opHas.toFixed(2)} left`);
    if (opHas < 30) log(`refill: the operator is low (${opHas.toFixed(2)} HBAR): refill it from the faucet`);
  }
  return done;
}
