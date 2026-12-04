import { describe, expect, it } from "vitest";
import { decide } from "../src/rule.ts";

const fee = 100n; // 0.0001 USD
describe("seller rule", () => {
  it("sends one hour worth >= 3 x fee (roof noon ~621 units)", () => {
    expect(decide([621n], fee, false)).toMatchObject({ action: "send", count: 1 });
  });
  it("waits while small hours add up below 3 x fee", () => {
    expect(decide([60n, 80n], fee, false).action).toBe("wait");
  });
  it("sends when 6 hours are waiting", () => {
    expect(decide([10n, 10n, 10n, 10n, 10n, 10n, 10n], fee, false)).toMatchObject({ action: "send", count: 6 });
  });
  it("end of day: sends a remainder worth >= fee, skips one worth less", () => {
    expect(decide([60n, 50n], fee, true)).toMatchObject({ action: "send", count: 2 });
    expect(decide([40n], fee, true)).toMatchObject({ action: "skip" });
  });
});
