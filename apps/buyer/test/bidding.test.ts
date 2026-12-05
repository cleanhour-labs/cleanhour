import { describe, expect, it } from "vitest";
import { decideBid, marketMemory, type MarketRecord } from "../src/bidding.ts";

const none = { contests: 0, winningPremiumPct: 0 };
const base = { askUnits: 10_000n, capPct: 25, jobHour: false, fallbackUnits: null, paceUnits: 1_000_000n, memory: none };

describe("smart bids", () => {
  it("nobody competed lately: bid the asking price, whatever the cap", () => {
    expect(decideBid(base).bidUnits).toBe(10_000n);
  });
  it("after contests, bid just above the winning premium, but never above my value", () => {
    const job = decideBid({ ...base, jobHour: true, memory: { contests: 3, winningPremiumPct: 10 } });
    expect(job.bidUnits).toBe(11_100n); // 11 %: a step above 10 %, within the full 25 % cap of a job hour
    const plain = decideBid({ ...base, memory: { contests: 3, winningPremiumPct: 20 } });
    expect(plain.bidUnits).toBe(11_250n); // base load is worth half the cap: 12.5 %, not the 21 % it would take
    expect(plain.why).toMatch(/capped at my value/);
  });
  it("never pays more extra than falling back to the next-best certificates costs", () => {
    const d = decideBid({ ...base, jobHour: true, fallbackUnits: 10_300n, memory: { contests: 2, winningPremiumPct: 20 } });
    expect(d.bidUnits).toBe(10_300n);
  });
  it("is held to the budget pace", () => {
    expect(decideBid({ ...base, jobHour: true, paceUnits: 10_500n, memory: { contests: 2, winningPremiumPct: 20 } }).bidUnits).toBe(10_500n);
  });
  it("after being outbid, the next bid goes a step above the bid that beat it (within value)", () => {
    expect(decideBid({ ...base, jobHour: true, memory: { contests: 1, winningPremiumPct: 5, lastOutbidPct: 15 } }).bidUnits).toBe(11_600n);
  });
  it("a zero cap always bids the asking price", () => {
    expect(decideBid({ ...base, capPct: 0, jobHour: true, memory: { contests: 5, winningPremiumPct: 30 } }).bidUnits).toBe(10_000n);
  });
});

describe("market memory, read from the public market topic", () => {
  const t = "2026-12-05T12:10:";
  const recs: MarketRecord[] = [
    { at: `${t}00Z`, kind: "offer", offerId: "o1", askUnits: 1_000n },
    { at: `${t}01Z`, kind: "accept", bundle: "mine", offerIds: ["o1"], bidUnits: 1_100n },
    { at: `${t}02Z`, kind: "accept", bundle: "theirs", offerIds: ["o1"], bidUnits: 1_250n },
    { at: `${t}40Z`, kind: "sale", bundle: "theirs" },
    { at: `${t}41Z`, kind: "decline", bundle: "mine", reason: "outbid" },
    { at: `${t}05Z`, kind: "offer", offerId: "o2", askUnits: 1_000n },
    { at: `${t}06Z`, kind: "accept", bundle: "solo", offerIds: ["o2"], bidUnits: 1_000n },
    { at: `${t}30Z`, kind: "sale", bundle: "solo" },
  ];
  it("counts only contested sales, takes the premium that won, and notices when I was outbid", () => {
    const m = marketMemory(recs, new Date("2026-12-05T13:00:00Z"), 24, new Set(["mine"]));
    expect(m).toEqual({ contests: 1, winningPremiumPct: 25, lastOutbidPct: 25 });
  });
  it("forgets contests older than the window", () => {
    expect(marketMemory(recs, new Date("2026-12-07T13:00:00Z"), 24).contests).toBe(0);
  });
});
