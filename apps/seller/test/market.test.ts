import { describe, expect, it } from "vitest";
import { bestSoFar, promisedElsewhere } from "../src/market.ts";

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

describe("first accept wins: one certificate is never promised twice", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const mb = (status: "signed" | "cosigned" | "declined", validUntil?: string) => ({
    offers: {},
    handled: {},
    sales: { "bundle-a": { status, validUntil, offerIds: ["roof-lagos:2026-12-05T11Z:400:r1"] } },
  });
  it("a second accept for an offer with live signed bytes is refused", () => {
    expect(promisedElsewhere(mb("signed", "2026-12-05T12:01:00Z"), "roof-lagos:2026-12-05T11Z:400:r1", "bundle-b", now)).toBe("bundle-a");
    expect(promisedElsewhere(mb("cosigned"), "roof-lagos:2026-12-05T11Z:400:r1", "bundle-b", now)).toBe("bundle-a");
  });
  it("expired bytes, a declined bundle or the same bundle don't block", () => {
    expect(promisedElsewhere(mb("signed", "2026-12-05T11:59:00Z"), "roof-lagos:2026-12-05T11Z:400:r1", "bundle-b", now)).toBeNull();
    expect(promisedElsewhere(mb("declined"), "roof-lagos:2026-12-05T11Z:400:r1", "bundle-b", now)).toBeNull();
    expect(promisedElsewhere(mb("signed", "2026-12-05T12:01:00Z"), "roof-lagos:2026-12-05T11Z:400:r1", "bundle-a", now)).toBeNull();
  });
});
