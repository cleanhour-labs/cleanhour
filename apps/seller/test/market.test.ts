import { describe, expect, it } from "vitest";
import { auction, bestSoFar, lostReason, promisedElsewhere, type BidView } from "../src/market.ts";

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

describe("sealed bids: the highest bid in the window wins", () => {
  const offer = "roof-lagos:2026-12-05T11Z:400:r1";
  const bid = (seq: number, at: string, bidUnits: bigint, ids = [offer]): BidView => ({ seq, at, bundle: `b${seq}`, offerIds: ids, askUnits: 3_000n, bidUnits });
  const a = bid(10, "2026-12-05T12:10:00Z", 3_300n); // +10 %
  const b = bid(11, "2026-12-05T12:10:04Z", 3_750n); // +25 %
  it("waits until the window after the first bid has passed", () => {
    expect(auction(a, [a, b], new Date("2026-12-05T12:10:20Z"), 30).kind).toBe("wait");
  });
  it("then the higher bid wins and the lower one loses to it, whatever the order", () => {
    const now = new Date("2026-12-05T12:10:31Z");
    expect(auction(b, [a, b], now, 30).kind).toBe("win");
    const lost = auction(a, [a, b], now, 30);
    expect(lost.kind === "lose" && lost.to.seq).toBe(11);
  });
  it("equal bids: the earlier accept wins; bids for other certificates don't compete", () => {
    const now = new Date("2026-12-05T12:11:00Z");
    const c = bid(12, "2026-12-05T12:10:05Z", 3_300n);
    expect(auction(a, [a, c], now, 30).kind).toBe("win");
    const other = bid(13, "2026-12-05T12:10:01Z", 9_000n, ["wind-sim:2026-12-05T11Z:401:r1"]);
    expect(auction(a, [a, other], now, 30).kind).toBe("win");
  });
});

describe("a losing buyer is told why, in its terms", () => {
  it("outbid, tied (the earlier bid wins), or no bid to compare", () => {
    expect(lostReason("3908", "0.003439")).toMatch(/^outbid: 0.003908 USD beat this bid of 0.003439/);
    expect(lostReason("2679", "0.002679")).toMatch(/tied at 0.002679 USD .* earlier bid wins/);
    expect(lostReason(undefined, "0.002679")).toMatch(/came first/);
  });
});
