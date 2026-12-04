// Figures derived from a DataSet. Pure functions, shared by every page.
import type { DataSet, Day, Hour, HourState } from "./types.ts";

export interface Tally {
  decided: number;
  clean: number; // real + bought
  real: number;
  bought: number;
  waiting: number;
  dirty: number;
  future: number;
}

export function tally(hours: Hour[]): Tally {
  const t: Tally = { decided: 0, clean: 0, real: 0, bought: 0, waiting: 0, dirty: 0, future: 0 };
  for (const h of hours) {
    t[h.state] += 1;
    if (h.state !== "future") t.decided += 1;
  }
  t.clean = t.real + t.bought;
  return t;
}

export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

export const today = (d: DataSet): Day => d.days[d.days.length - 1];
export const allHours = (d: DataSet): Hour[] => d.days.flatMap((x) => x.hours);
export const findHour = (d: DataSet, id: string) => allHours(d).find((h) => h.id === id);

export function weekCost(d: DataSet) {
  return d.days.reduce(
    (s, x) => ({
      purchases: s.purchases + x.book.purchasesUSD,
      fees: s.fees + x.book.supplyFeesUSD + x.book.baseCallsUSD,
    }),
    { purchases: 0, fees: 0 },
  );
}

export function kwhBought(hours: Hour[]) {
  return hours.reduce((s, h) => s + (h.decision.kind === "buy" ? h.decision.kWh : 0), 0);
}

export const STATE_LABEL: Record<HourState, string> = {
  real: "Clean, real roof",
  bought: "Clean, simulated plant",
  waiting: "Awaiting signature",
  dirty: "Dirty",
  future: "Not yet",
};

/** Totals and budgets: 2 decimals. Certificate prices: 4 decimals (they are fractions of a cent). */
export const usd = (x: number, dp: 2 | 4 = 2) => x.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const price = (x: number) => usd(x, 4);
export const kwh = (x: number) =>
  x >= 100 ? Math.round(x).toLocaleString("en-US") : x >= 10 ? x.toFixed(1) : x.toFixed(2);
