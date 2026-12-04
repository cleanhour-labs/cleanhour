// The comparison the M5 "raises coverage" claim is measured against: the M3 rule replayed offline on the same
// day's verified supply and budget. Each hour: buy the single cheapest certificate if affordable (above the
// threshold: one schedule at a time, never executed offline), jobs left at their default times. Pure.
import type { Chunk } from "./plan.ts";

export function baseline(loadByHour: number[], supply: Chunk[][], budget: bigint, threshold: bigint) {
  let left = budget;
  let waiting = false;
  const bought = loadByHour.map(() => 0);
  supply.forEach((chunks, h) => {
    const c = [...chunks].sort((a, b) => (a.units < b.units ? -1 : a.units > b.units ? 1 : 0))[0];
    if (!c || c.units > left) return;
    if (c.units > threshold) {
      if (!waiting) {
        waiting = true;
        left -= c.units;
      }
      return;
    }
    left -= c.units;
    bought[h] = c.kWh;
  });
  const clean = loadByHour.filter((l, h) => bought[h] + 1e-9 >= l).length;
  const matched = loadByHour.reduce((a, l, h) => a + Math.min(l, bought[h]), 0) / loadByHour.reduce((a, l) => a + l, 0);
  return { clean, matched, bought };
}
