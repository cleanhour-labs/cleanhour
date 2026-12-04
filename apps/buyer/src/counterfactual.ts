// "The same day without the battery": re-run the buyer's own planner on the day's recorded, verified offers, with
// and without storage, same load, budget and approval behaviour. Pure. (The live day's actual result is reported
// separately; this isolates what storage changed.)
import { chooseTargets, cleanHours, loadProfile, placeJobs, type Chunk, type LoadModel } from "./plan.ts";

export interface Sim {
  clean: number;
  cleanHours: number[];
}

/** `approveEach`: the human signed each large buy before the next one (as in a live demo). */
export function simulateDay(load: LoadModel, supply: Chunk[][], budget: bigint, threshold: bigint, approveEach: boolean): Sim {
  const n = supply.length;
  let left = budget;
  let waiting = false;
  let starts = placeJobs(load, supply).starts;
  const bought = supply.map(() => 0);
  for (let i = 0; i < n; i++) {
    const fixed = Object.fromEntries(Object.entries(starts).filter(([, s]) => s <= i));
    const mix = supply.map((h, j) => (j < i ? [] : h));
    starts = placeJobs(load, mix, fixed).starts;
    const L = loadProfile(load, n, starts);
    const prio = new Set(L.map((l, k) => (l > load.baseKwh ? k : -1)).filter((k) => k >= 0));
    const t = chooseTargets(L, mix, left, i, { priority: prio, threshold, maxLarge: waiting ? 0 : 1 })[i];
    if (!t.target || !t.cover) continue;
    left -= t.cover.units;
    if (t.cover.units > threshold && !approveEach) {
      waiting = true;
      continue;
    }
    bought[i] = t.cover.kWh;
  }
  const L = loadProfile(load, n, starts);
  return { clean: cleanHours(L, bought), cleanHours: L.map((l, k) => (bought[k] + 1e-9 >= l ? k : -1)).filter((k) => k >= 0) };
}
