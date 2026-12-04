import { describe, expect, it } from "vitest";
import { toUnits } from "@cleanhour/hedera";
import { chooseBuy, remaining, type DayBook } from "../src/rule.ts";

const item = (serial: number, priceUSD: string, plant = "roof-lagos") => ({
  plant, serial, kWh: "1.000", meterSeq: serial, offerId: `${plant}:2026-12-03T10Z:${serial}:r1`, priceUSD, usdPerMWh: "3", rule: "normal", expiry: "2026-12-05T00:00:00Z",
});
const book = (cap = "7.00", spent = "0"): DayBook => ({ capUnits: toUnits(cap), purchases: toUnits(spent), supplyFees: 100n, baseCalls: 5000n });
const base = { hour: "2026-12-03T10Z", perPurchaseCap: toUnits("1.00"), largeWaiting: false, done: new Set<string>(), toUnits };

describe("one budget", () => {
  it("remaining = cap - purchases - supply fees - Base calls", () => expect(remaining(book("7.00", "1.00"))).toBe(toUnits("5.99490")));
});

describe("M3 buy rule", () => {
  it("buys the cheapest offer for the hour, spot under the cap", () => {
    const c = chooseBuy({ ...base, book: book(), hours: [{ hour: base.hour, items: [item(2, "0.50"), item(1, "0.0006")] }] });
    expect(c.kind).toBe("spot");
    expect(c.kind !== "none" && c.item.serial).toBe(1);
  });
  it("above the per-purchase cap: the scheduled path, one at a time", () => {
    const hours = [{ hour: base.hour, items: [item(3, "1.31", "solar-sim")] }];
    expect(chooseBuy({ ...base, book: book(), hours }).kind).toBe("large");
    expect(chooseBuy({ ...base, book: book(), hours, largeWaiting: true }).kind).toBe("none");
  });
  it("stops at budget: accepts a dirty hour", () => {
    const c = chooseBuy({ ...base, book: book("0.50", "0.45"), hours: [{ hour: base.hour, items: [item(1, "0.10")] }] });
    expect(c).toMatchObject({ kind: "none", why: expect.stringMatching(/remaining budget/) });
  });
  it("no forward buys: offers for a later hour are never chosen", () => {
    const c = chooseBuy({ ...base, book: book(), hours: [{ hour: "2026-12-03T11Z", items: [item(1, "0.0006")] }] });
    expect(c.kind).toBe("none");
  });
  it("skips offers already handled", () => {
    const c = chooseBuy({ ...base, book: book(), done: new Set([item(1, "0").offerId]), hours: [{ hour: base.hour, items: [item(1, "0.0006")] }] });
    expect(c.kind).toBe("none");
  });
});
