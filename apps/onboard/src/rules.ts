// A new buyer's rules from the sign-up form. Everything is checked and bounded; anything else is refused.
import type { AgentRules } from "@cleanhour/hedera";

export class RulesError extends Error {}

const num = (v: unknown, lo: number, hi: number, what: string) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < lo || n > hi) throw new RulesError(`${what} must be between ${lo} and ${hi}`);
  return n;
};
const int = (v: unknown, lo: number, hi: number, what: string) => {
  const n = num(v, lo, hi, what);
  if (!Number.isInteger(n)) throw new RulesError(`${what} must be a whole number`);
  return n;
};

export function parseRules(v: unknown): AgentRules {
  if (!v || typeof v !== "object") throw new RulesError("rules missing");
  const r = v as Record<string, unknown>;
  const load = (r.load ?? {}) as Record<string, unknown>;
  const jobsIn = Array.isArray(load.jobs) ? load.jobs : [];
  if (jobsIn.length > 2) throw new RulesError("at most 2 movable jobs");
  const jobs = jobsIn.map((j, i) => {
    const o = (j ?? {}) as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.trim().toLowerCase() : "";
    if (!/^[a-z0-9-]{1,24}$/.test(id)) throw new RulesError(`job ${i + 1}: name must be 1-24 of a-z, 0-9, -`);
    const hours = int(o.hours, 1, 4, `job ${id} hours`);
    const earliest = int(o.earliest, 0, 23, `job ${id} earliest hour`);
    const deadline = int(o.deadline, 0, 23, `job ${id} deadline hour`);
    if (deadline - earliest + 1 < hours) throw new RulesError(`job ${id} doesn't fit between ${earliest}:00 and ${deadline}:00`);
    return { id, kWh: num(o.kWh, 0.1, 2000, `job ${id} kWh`), hours, earliest, deadline };
  });
  if (new Set(jobs.map((j) => j.id)).size !== jobs.length) throw new RulesError("job names must differ");
  return {
    budgetNGN: int(r.budgetNGN, 500, 50_000, "daily budget (NGN)"),
    approvalThresholdUSD: num(r.approvalThresholdUSD, 0.05, 10, "approval threshold (USD)").toFixed(2),
    load: { baseKwh: num(load.baseKwh, 0.1, 1000, "base load (kWh per hour)"), jobs },
    ...(r.bidPremiumPct !== undefined ? { bidPremiumPct: int(r.bidPremiumPct, 0, 50, "bid over the asking price (%)") } : {}),
  };
}
