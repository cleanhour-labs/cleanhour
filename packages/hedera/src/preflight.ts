// HBAR pre-flight: estimate what a run will spend in fees and refuse to start if an account is short.
import { hbarCost } from "./config.ts";
import { loadState, type AgentRole } from "./state.ts";
import { get } from "./mirror.ts";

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
