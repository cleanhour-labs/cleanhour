import { describe, expect, it } from "vitest";
import { bestSoFar } from "../src/market.ts";

describe("pricing input: best certified hour so far", () => {
  const day = ["2026-12-02T23Z", "2026-12-03T00Z", "2026-12-03T05Z", "2026-12-03T06Z"];
  const readings = {
    "solar-sim:2026-12-02T23Z": { kWh: "400.000" }, // dishonest night claim
    "solar-sim:2026-12-03T05Z": { kWh: "4.800" },
    "solar-sim:2026-12-03T06Z": { kWh: "147.200" },
  };
  const requests = {
    "solar-sim:2026-12-02T23Z": { status: "rejected" },
    "solar-sim:2026-12-03T05Z": { status: "issued" },
    "solar-sim:2026-12-03T06Z": { status: "issued" },
  };
  it("ignores rejected readings", () => expect(bestSoFar(readings, requests, "solar-sim", day, "2026-12-03T05Z")).toBe(4.8));
  it("never looks ahead of the hour", () => expect(bestSoFar(readings, requests, "solar-sim", day, "2026-12-03T05Z")).not.toBe(147.2));
  it("includes the hour itself", () => expect(bestSoFar(readings, requests, "solar-sim", day, "2026-12-03T06Z")).toBe(147.2));
});
