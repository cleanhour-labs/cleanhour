// The buyer's deterministic optimiser (M5). Pure: same inputs, same plan. The LLM never decides anything here.
//  1. Shift: place each flexible job in its window where covering it is cheapest (forecast supply).
//  2. Targets: the cheapest-to-cover hours that fit the remaining budget get bought; the rest are dirty.

export interface Chunk {
  key: string; // offerId when real, "<plant>:<hour>:<n>" when forecast
  plant: string;
  kWh: number;
  units: bigint; // price in USD units (6 dp)
}
export interface Job {
  id: string;
  kWh: number; // per hour it runs
  hours: number; // consecutive hours
  earliest: number; // index into the day's hours (0 = first Lagos hour)
  deadline: number; // last index the job may still run in (inclusive)
}
export interface LoadModel {
  baseKwh: number;
  jobs: Job[];
}

/** Cheapest set of chunks whose kWh covers `load`; null if the hour can't be covered. */
export function coverSet(load: number, chunks: Chunk[]): { picks: Chunk[]; units: bigint; kWh: number } | null {
  if (load <= 0) return { picks: [], units: 0n, kWh: 0 };
  const total = chunks.reduce((a, c) => a + c.kWh, 0);
  if (total + 1e-9 < load) return null;
  // Greedy by price per kWh (cheapest first), larger chunks first on ties; then drop picks no longer needed.
  const sorted = [...chunks].sort((a, b) => {
    const pa = Number(a.units) / a.kWh;
    const pb = Number(b.units) / b.kWh;
    return pa !== pb ? pa - pb : b.kWh - a.kWh || a.key.localeCompare(b.key);
  });
  const picks: Chunk[] = [];
  let kWh = 0;
  for (const c of sorted) {
    if (kWh + 1e-9 >= load) break;
    picks.push(c);
    kWh += c.kWh;
  }
  // Remove the most expensive picks that aren't needed (keeps coverage, lowers cost).
  for (const c of [...picks].sort((a, b) => Number(b.units - a.units))) {
    if (kWh - c.kWh + 1e-9 >= load) {
      picks.splice(picks.indexOf(c), 1);
      kWh -= c.kWh;
    }
  }
  // A small load: one certificate that covers it alone may cost less in total than the greedy mix (which prefers
  // big chunks on equal price per kWh). Take the cheapest single cover when it is cheaper.
  const cost = picks.reduce((a, c) => a + c.units, 0n);
  const single = chunks.filter((c) => c.kWh + 1e-9 >= load).sort((a, b) => Number(a.units - b.units) || a.kWh - b.kWh || a.key.localeCompare(b.key))[0];
  if (single && single.units < cost) return { picks: [single], units: single.units, kWh: single.kWh };
  return { picks, units: cost, kWh };
}

/** Load per hour index for a placement (job id → start index). */
export function loadProfile(load: LoadModel, n: number, starts: Record<string, number>): number[] {
  const out = Array.from({ length: n }, () => load.baseKwh);
  for (const j of load.jobs) {
    const s = starts[j.id] ?? j.earliest;
    for (let h = s; h < s + j.hours && h < n; h++) out[h] += j.kWh;
  }
  return out;
}

export interface Placement {
  starts: Record<string, number>;
  shifts: { job: string; from: number; to: number; why: string; closeCall: boolean }[];
}

/**
 * Place jobs (largest first). For each start in the window, the extra cost of covering the job's hours
 * (cover(base+placed+job) − cover(base+placed)). Uncoverable starts score worst. A job keeps its earliest
 * start unless another start is strictly cheaper. `fixed` = jobs already started (never moved).
 */
export function placeJobs(load: LoadModel, supply: Chunk[][], fixed: Record<string, number> = {}): Placement {
  const n = supply.length;
  const starts: Record<string, number> = { ...fixed };
  const shifts: Placement["shifts"] = [];
  const BIG = 10n ** 15n;
  for (const j of [...load.jobs].sort((a, b) => b.kWh * b.hours - a.kWh * a.hours || a.id.localeCompare(b.id))) {
    if (j.id in fixed) continue;
    const scores: { s: number; extra: bigint }[] = [];
    for (let s = j.earliest; s + j.hours - 1 <= Math.min(j.deadline, n - 1); s++) {
      const before = loadProfile({ ...load, jobs: load.jobs.filter((x) => x.id in starts) }, n, starts);
      let extra = 0n;
      for (let h = s; h < s + j.hours; h++) {
        const withJob = coverSet(before[h] + j.kWh, supply[h]);
        const without = coverSet(before[h], supply[h]);
        extra += withJob ? withJob.units - (without?.units ?? 0n) : BIG;
      }
      scores.push({ s, extra });
    }
    if (!scores.length) {
      starts[j.id] = j.earliest;
      continue;
    }
    const best = scores.reduce((a, b) => (b.extra < a.extra ? b : a));
    const atEarliest = scores.find((x) => x.s === j.earliest)!;
    const sorted = [...scores].sort((a, b) => (a.extra < b.extra ? -1 : a.extra > b.extra ? 1 : 0));
    const second = sorted[1];
    const closeCall = !!second && best.extra < BIG && Number(second.extra - best.extra) <= Number(best.extra) * 0.1;
    if (best.extra < atEarliest.extra) {
      starts[j.id] = best.s;
      shifts.push({
        job: j.id,
        from: j.earliest,
        to: best.s,
        why: atEarliest.extra >= BIG ? "no clean supply to cover it at its default time" : `covering it costs ${best.extra} units instead of ${atEarliest.extra}`,
        closeCall,
      });
    } else starts[j.id] = j.earliest;
  }
  return { starts, shifts };
}

export interface HourPlan {
  index: number;
  load: number;
  cover: { picks: Chunk[]; units: bigint; kWh: number } | null;
  target: boolean;
  why: string;
  dirtyBy?: "budget" | "large-waiting" | "no-supply";
}

export interface TargetOpts {
  /** Hours that get the first claim on the budget (where a flexible job was placed for its clean supply). */
  priority?: Set<number>;
  /** Purchases above this need the human's 2-of-2 signature... */
  threshold?: bigint;
  /** ...and at most this many of them can still happen (one waits at a time). */
  maxLarge?: number;
}

/**
 * Target hours (from index `from` on) within `budget`: priority (job) hours first, then the cheapest coverable
 * hours; earlier hours win ties. Never plans more large purchases than can execute.
 */
export function chooseTargets(loadByHour: number[], supply: Chunk[][], budget: bigint, from = 0, opts: TargetOpts = {}): HourPlan[] {
  const plans: HourPlan[] = loadByHour.map((load, index) => ({ index, load, cover: index >= from ? coverSet(load, supply[index]) : null, target: false, why: "" }));
  const prio = (p: HourPlan) => (opts.priority?.has(p.index) ? 0 : 1);
  const coverable = plans
    .filter((p) => p.cover)
    .sort((a, b) => prio(a) - prio(b) || (a.cover!.units < b.cover!.units ? -1 : a.cover!.units > b.cover!.units ? 1 : a.index - b.index));
  let left = budget;
  let large = opts.maxLarge ?? Infinity;
  for (const p of coverable) {
    const isLarge = opts.threshold !== undefined && p.cover!.units > opts.threshold;
    if (isLarge && large <= 0) {
      p.why = `cover costs ${p.cover!.units} units and needs the human's signature, but a large buy already waits: dirty`;
      p.dirtyBy = "large-waiting";
      continue;
    }
    if (p.cover!.units <= left) {
      if (isLarge) large--;
      p.target = true;
      left -= p.cover!.units;
      p.why = `cover ${p.load} kWh for ${p.cover!.units} units`;
    } else {
      p.why = `cover costs ${p.cover!.units} units, more than the budget left for it: dirty`;
      p.dirtyBy = "budget";
    }
  }
  for (const p of plans)
    if (!p.cover && p.index >= from) {
      p.why = `not enough clean supply for ${p.load} kWh: dirty`;
      p.dirtyBy = "no-supply";
    }
  return plans;
}

/** Clean hours given what was actually bought per hour (kWh). */
export const cleanHours = (load: number[], bought: number[]) => load.filter((l, i) => (bought[i] ?? 0) + 1e-9 >= l).length;
