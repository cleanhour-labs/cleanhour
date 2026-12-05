import { describe, expect, it } from "vitest";
import { chooseTargets, cleanHours, coverSet, loadProfile, placeJobs, type Chunk, type LoadModel } from "../src/plan.ts";

const c = (plant: string, kWh: number, rate = 3, i = 0): Chunk => ({ key: `${plant}:${kWh}:${i}`, plant, kWh, units: BigInt(Math.ceil(kWh * 1000 * rate)) });
const chunks = (plant: string, kWh: number, rate = 3) => {
  const out: Chunk[] = [];
  for (let left = kWh, i = 0; left > 0; left -= 100, i++) out.push(c(plant, Math.min(100, left), rate, i));
  return out;
};

describe("cover set", () => {
  it("cheapest set whose kWh covers the load", () => {
    const s = coverSet(100, [c("roof", 0.2), c("wind", 100, 3.75), c("solar", 100, 3)]);
    expect(s?.picks.map((p) => p.plant)).toEqual(["solar"]);
    expect(s?.units).toBe(300_000n);
  });
  it("combines chunks when one isn't enough, and drops picks that aren't needed", () => {
    const s = coverSet(400, chunks("solar", 1144));
    expect(s?.picks).toHaveLength(4);
    expect(s?.kWh).toBe(400);
  });
  it("null when supply can't cover the load: dirty", () => expect(coverSet(400, chunks("wind", 227))).toBeNull());
});

describe("job shifting", () => {
  const night = chunks("wind", 200);
  const noon = chunks("solar", 1100);
  const supply = [night, night, night, noon, noon, night];
  const load: LoadModel = { baseKwh: 100, jobs: [{ id: "batch", kWh: 300, hours: 2, earliest: 0, deadline: 5 }] };
  it("moves the job into the solar peak", () => {
    const p = placeJobs(load, supply);
    expect(p.starts.batch).toBe(3);
    expect(p.shifts[0]).toMatchObject({ job: "batch", from: 0, to: 3 });
  });
  it("never outside its window", () => {
    const p = placeJobs({ ...load, jobs: [{ ...load.jobs[0], deadline: 2 }] }, supply);
    expect(p.starts.batch + 2 - 1).toBeLessThanOrEqual(2);
  });
  it("with flat supply it stays at its earliest start", () => {
    const p = placeJobs(load, Array(6).fill(chunks("solar", 1100)));
    expect(p.starts.batch).toBe(0);
    expect(p.shifts).toEqual([]);
  });
  it("a started job is never moved", () => expect(placeJobs(load, supply, { batch: 0 }).starts.batch).toBe(0));
  it("load profile sums base and running jobs", () => expect(loadProfile(load, 6, { batch: 3 })).toEqual([100, 100, 100, 400, 400, 100]));
});

describe("budget targets", () => {
  const supply = [chunks("wind", 200), chunks("wind", 200, 3.75), chunks("solar", 1100)];
  it("cheapest coverable hours first, within budget; the rest dirty with the reason", () => {
    const t = chooseTargets([100, 100, 400], supply, 700_000n);
    expect(t.map((x) => x.target)).toEqual([true, true, false]);
    expect(t[2].why).toMatch(/budget/);
  });
  it("budget exhausted: no more targets", () => expect(chooseTargets([100, 100], supply.slice(0, 2), 100_000n).some((x) => x.target)).toBe(false));
  it("hours before `from` are never targeted (no buying the past twice)", () => expect(chooseTargets([100, 100], supply.slice(0, 2), 10_000_000n, 1)[0].target).toBe(false));
  it("clean hours count full coverage only", () => expect(cleanHours([100, 400], [100, 399])).toBe(1));
});

describe("job hours first, and only executable large buys", () => {
  const c = (kWh: number, units: bigint, k: string): Chunk => ({ key: k, plant: "x", kWh, units });
  const sup = [[c(100, 300_000n, "a")], [c(400, 1_200_000n, "b")], [c(100, 300_000n, "c")]];
  it("a job hour inside a small budget gets the budget before cheaper base hours", () => {
    const t = chooseTargets([100, 400, 100], sup, 1_500_000n, 0, { priority: new Set([1]), threshold: 1_000_000n, maxLarge: 1 });
    expect(t.map((x) => x.target)).toEqual([true, true, false]);
    expect(t[2].dirtyBy).toBe("budget");
  });
  it("with a large buy already waiting, no budget is held for another one", () => {
    const t = chooseTargets([100, 400, 100], sup, 1_500_000n, 0, { priority: new Set([1]), threshold: 1_000_000n, maxLarge: 0 });
    expect(t.map((x) => x.target)).toEqual([true, false, true]);
    expect(t[1].dirtyBy).toBe("large-waiting");
  });
  it("no supply is labelled as such", () => expect(chooseTargets([100], [[]], 1_000_000n)[0].dirtyBy).toBe("no-supply"));
});

describe("small loads buy small certificates", () => {
  it("a 0.5 kWh household takes a 2.7 kWh rooftop certificate, not 100 kWh at the same price per kWh", () => {
    const u = (kWh: number) => BigInt(Math.round(kWh * 3000)); // 3 USD/MWh in 6-decimal units
    const c = coverSet(0.5, [
      { key: "big", plant: "solar-sim", kWh: 100, units: u(100) },
      { key: "roof", plant: "probe-plant", kWh: 2.692, units: u(2.692) },
    ])!;
    expect(c.picks.map((p) => p.key)).toEqual(["roof"]);
  });
});
