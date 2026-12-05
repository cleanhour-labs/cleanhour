import { describe, expect, it } from "vitest";
import type { Reading } from "@cleanhour/hedera";
import { decideItem, parseIssueRequest, type IssueDeps } from "../src/issue.ts";

const hour = "2026-12-03T12Z";
const reading = (over: Partial<Reading> = {}): Reading => ({ v: 1, plant: "solar-sim", hour, kWh: "1000.000", avgW: 1e6, source: "sim", coveredSec: 3600, ...over });
const afterHour = new Date("2026-12-03T13:05:00Z");

function deps(over: Partial<IssueDeps> = {}, r: Reading | null = reading(), at = afterHour) {
  const minted: string[] = [];
  const d: IssueDeps = {
    getReading: async () => (r ? { reading: r, consensusAt: at } : null),
    existing: async () => null,
    seqUsed: async () => false,
    weather: async () => ({ ghi: 700, wind80: 5 }),
    mint: async (plant, h) => {
      minted.push(`${plant}:${h}`);
      return { serials: [9, 10], duplicate: false };
    },
    ...over,
  };
  return { d, minted };
}

describe("pointer trust", () => {
  it("issues an honest reading", async () => {
    const { d, minted } = deps();
    expect((await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).status).toBe("issued");
    expect(minted).toEqual(["solar-sim:2026-12-03T12Z"]);
  });
  it("rejects a seq whose reading names another hour or plant", async () => {
    for (const r of [reading({ hour: "2026-12-03T11Z" }), reading({ plant: "wind-sim" })]) {
      const { d, minted } = deps({}, r);
      const res = await decideItem("solar-sim", { hour, meterSeq: 5 }, d);
      expect(res.status).toBe("rejected");
      expect(minted).toEqual([]);
    }
  });
  it("rejects a reading posted before the end of its hour", async () => {
    const { d } = deps({}, reading(), new Date("2026-12-03T12:59:59Z"));
    expect(await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).toMatchObject({ status: "rejected", reason: /before its hour ended/ });
  });
  it("rejects a meterSeq already used", async () => {
    const { d, minted } = deps({ seqUsed: async () => true });
    expect(await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).toMatchObject({ status: "rejected", reason: /already used/ });
    expect(minted).toEqual([]);
  });
  it("missing reading -> rejected", async () => {
    const { d } = deps({}, null);
    expect((await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).status).toBe("rejected");
  });
  it("same reading again -> duplicate, no mint", async () => {
    const { d, minted } = deps({ existing: async () => ({ serials: [3, 4], delivered: true, seq: 5 }) });
    expect(await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).toMatchObject({ status: "duplicate", serials: [3, 4] });
    expect(minted).toEqual([]);
  });
  it("same reading, partly minted (crash) -> goes on to mint the rest", async () => {
    const { d, minted } = deps({ existing: async () => ({ serials: [3], delivered: false, seq: 5 }) });
    expect((await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).status).toBe("issued");
    expect(minted).toEqual(["solar-sim:2026-12-03T12Z"]);
  });
  it("a different reading for a certified hour is rejected, not passed off as a duplicate", async () => {
    const { d, minted } = deps({ existing: async () => ({ serials: [3], delivered: false, seq: 4 }) }, reading({ kWh: "400.000" }));
    expect(await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).toMatchObject({ status: "rejected", reason: /already certified/ });
    expect(minted).toEqual([]);
  });
  it("dishonest night solar is rejected by physics", async () => {
    const { d, minted } = deps({ weather: async () => ({ ghi: 0, wind80: 5 }) }, reading({ kWh: "400.000" }));
    expect(await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).toMatchObject({ status: "rejected", reason: /above physical limit/ });
    expect(minted).toEqual([]);
  });
});

describe("request validation", () => {
  const now = new Date("2026-12-04T00:00:00Z");
  it("accepts a valid batch", () => {
    expect(parseIssueRequest({ plant: "roof-lagos", items: [{ hour, meterSeq: 1 }, { hour: "2026-12-03T13Z", meterSeq: 2 }] }, now)).not.toBeTypeOf("string");
  });
  it.each([
    ["unknown plant", { plant: "x", items: [{ hour, meterSeq: 1 }] }],
    ["too many", { plant: "roof-lagos", items: Array.from({ length: 7 }, (_, i) => ({ hour: `2026-12-03T0${i}Z`, meterSeq: i + 1 })) }],
    ["incomplete hour", { plant: "roof-lagos", items: [{ hour: "2026-12-04T00Z", meterSeq: 1 }] }],
    ["dup seq", { plant: "roof-lagos", items: [{ hour, meterSeq: 1 }, { hour: "2026-12-03T13Z", meterSeq: 1 }] }],
    ["bad seq", { plant: "roof-lagos", items: [{ hour, meterSeq: 1.5 }] }],
  ])("rejects %s", (_n, body) => {
    expect(parseIssueRequest(body, now)).toBeTypeOf("string");
  });
});

describe("WeatherXM cross-check (independent observations, bought over x402)", () => {
  it("a reading physics allows but WeatherXM contradicts (UV 0 all hour) is refused and nothing is minted", async () => {
    const { d, minted } = deps({ observed: async () => ({ obs: { uvMax: 0, windMaxKmh: 5 } }) });
    expect(await decideItem("solar-sim", { hour, meterSeq: 5 }, d)).toMatchObject({ status: "rejected", reason: /WeatherXM shows UV 0/ });
    expect(minted).toEqual([]);
  });
  it("agreeing observations pass; when WeatherXM is unavailable the physics check alone decides", async () => {
    expect((await decideItem("solar-sim", { hour, meterSeq: 5 }, deps({ observed: async () => ({ obs: { uvMax: 8, windMaxKmh: 10 } }) }).d)).status).toBe("issued");
    expect((await decideItem("solar-sim", { hour, meterSeq: 5 }, deps({ observed: async () => ({ unavailable: "daily limit" }) }).d)).status).toBe("issued");
  });
});
