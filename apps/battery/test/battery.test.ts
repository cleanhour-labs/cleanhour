import { describe, expect, it } from "vitest";
import { chargeHours, storagePrice } from "../src/agent.ts";

describe("battery pricing rule", () => {
  it("base × 1.6, with break-even ×1.14 (0.88 round trip) and margin ×0.46 logged", () => {
    const p = storagePrice("100.000", "3", 1.6, 0.88);
    expect(p.usdPerMWh).toBe("4.800000");
    expect(p.units).toBe(480_000n); // 100 kWh × 4.8 USD/MWh = 0.48 USD
    expect(p.breakEvenMultiple).toBe(1.14);
    expect(p.marginMultiple).toBe(0.46);
  });
});

describe("charge hours", () => {
  it("the two sunniest forecast hours between 09:00 and 16:00 Lagos", () => {
    const day = Array.from({ length: 24 }, (_, i) => `h${String(i).padStart(2, "0")}`);
    const ghi = new Map(day.map((h, i) => [h, i === 12 ? 900 : i === 11 ? 850 : i === 20 ? 999 : 100]));
    expect(chargeHours(day, ghi)).toEqual(["h11", "h12"]); // h20 (night index) is outside the window
  });
});
