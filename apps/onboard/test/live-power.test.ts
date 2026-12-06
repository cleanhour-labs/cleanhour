import { describe, expect, it } from "vitest";
import { LIVE_EVERY_MS, isFresh, stationOf } from "../src/live-power.ts";

describe("live power", () => {
  it("asks Deye at most once per 5 minutes", () => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    expect(LIVE_EVERY_MS).toBe(300_000);
    expect(isFresh({ fetchedAt: "2026-12-06T09:56:00Z" }, now)).toBe(true);
    expect(isFresh({ fetchedAt: "2026-12-06T09:55:00Z" }, now)).toBe(false);
    expect(isFresh(null, now)).toBe(false);
  });
  it("only vendor-read plants have a live reading; simulated ones never call Deye", () => {
    expect(stationOf("roof-lagos")).toBe("");
    expect(stationOf("solar-sim")).toBeNull();
    expect(stationOf("no-such-plant")).toBeNull();
  });
});
