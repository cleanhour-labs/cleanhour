import { describe, expect, it } from "vitest";
import { simulateDay } from "../src/counterfactual.ts";
import type { Chunk, LoadModel } from "../src/plan.ts";

const c = (plant: string, kWh: number, units: bigint): Chunk => ({ key: `${plant}${kWh}${units}`, plant, kWh, units });
describe("same day with and without storage", () => {
  const load: LoadModel = { baseKwh: 100, jobs: [{ id: "night-job", kWh: 300, hours: 1, earliest: 1, deadline: 1 }] };
  const supply = [[c("wind-sim", 100, 300_000n)], [c("wind-sim", 100, 300_000n), c("battery-sim", 100, 480_000n), c("battery-sim", 100, 480_000n), c("battery-sim", 100, 480_000n)]];
  it("storage covers the night job hour only with approvals; without storage it can't be covered", () => {
    expect(simulateDay(load, supply, 5_000_000n, 1_000_000n, true).clean).toBe(2);
    expect(simulateDay(load, supply.map((h) => h.filter((x) => x.plant !== "battery-sim")), 5_000_000n, 1_000_000n, true).clean).toBe(1);
    expect(simulateDay(load, supply, 5_000_000n, 1_000_000n, false).clean).toBe(1); // no approval during the day
  });
});
