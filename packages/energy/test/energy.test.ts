import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkReading, integrateFrames, omTimeFor, powerCurveShare, solarLimitKw, weather, type PhysicsParams } from "../src/index.ts";

const P: PhysicsParams = { solarTolerance: 1.3, windTolerance: 1.3, noiseFloorKw: 0.05, windCurve: { cutIn: 3, rated: 10, cutOut: 25 } };

describe("hour mapping", () => {
  it("our 12Z is Open-Meteo's 13:00 GMT; 23Z is next day's 00:00", () => {
    expect(omTimeFor("2026-12-04T12Z")).toBe("2026-12-04T13:00");
    expect(omTimeFor("2026-12-02T23Z")).toBe("2026-12-03T00:00");
  });
  it("weather() returns the END-labelled value for our START-labelled hour, and caches", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-"));
    let calls = 0;
    const fake = (async (url: string) => {
      calls++;
      expect(url).toContain("timezone=GMT");
      expect(url).toContain("start_date=2026-12-03&end_date=2026-12-04");
      const time = [...Array(48)].map((_, i) => new Date(Date.UTC(2026, 11, 3) + i * 3600e3).toISOString().slice(0, 13) + ":00");
      return new Response(JSON.stringify({ hourly: { time, shortwave_radiation: time.map((_, i) => i), wind_speed_80m: time.map(() => 36) } }));
    }) as unknown as typeof fetch;
    const now = new Date("2026-12-10T00:00:00Z");
    const w = await weather(6.51, 3.25, ["2026-12-03T12Z", "2026-12-03T23Z"], { cacheDir: dir, now, fetchImpl: fake });
    expect(w.get("2026-12-03T12Z")).toEqual({ ghi: 13, wind80: 10 }); // index 13 = 13:00
    expect(w.get("2026-12-03T23Z")!.ghi).toBe(24); // next day 00:00
    await weather(6.51, 3.25, ["2026-12-03T12Z"], { cacheDir: dir, now, fetchImpl: fake });
    expect(calls).toBe(1);
  });
});

describe("roof integration", () => {
  const h = 1_000_000_000 - (1_000_000_000 % 3600);
  it("steady 1000 W at 300 s steps = 1.000 kWh", () => {
    const frames = [...Array(12)].map((_, i) => ({ ts: h + i * 300, w: 1000 }));
    expect(integrateFrames(frames, h)).toEqual({ kWh: 1, coveredSec: 3600 });
  });
  it("a 600 s gap is counted once, frames outside the hour ignored", () => {
    const frames = [...Array(12)].map((_, i) => ({ ts: h + i * 300, w: 1000 })).filter((_, i) => i !== 5);
    frames.push({ ts: h - 300, w: 9999 }, { ts: h + 3600, w: 9999 });
    const r = integrateFrames(frames, h);
    expect(r.kWh).toBeCloseTo(1, 9);
    expect(r.coveredSec).toBe(3600);
  });
  it("missing data lowers coverage instead of inventing energy", () => {
    const r = integrateFrames([{ ts: h, w: 1200 }], h);
    expect(r).toEqual({ kWh: 0.1, coveredSec: 300 });
  });
});

describe("physics", () => {
  const solar = (kWh: number, ghi: number, capacityKw = 2000) => checkReading({ tech: "solar", capacityKw, kWh, ghi, wind80: 0 }, P);
  it("dishonest night claim (20% of 2 MW, GHI 0) is rejected", () => {
    const r = solar(400, 0);
    expect(r.ok).toBe(false);
    expect(r.limitKw).toBeCloseTo(0.05);
  });
  it("roof night noise (7 W) passes; 60 W at night is rejected", () => {
    expect(solar(0.007, 0, 6).ok).toBe(true);
    expect(solar(0.06, 0, 6).ok).toBe(false);
  });
  it("honest MW farm at dawn (GHI 5) passes", () => {
    expect(solar(2000 * 0.005 * 0.8, 5).ok).toBe(true); // 8 kW
  });
  it("day: at the bound passes, above it is rejected", () => {
    const lim = solarLimitKw(2000, 700, P);
    expect(solar(lim, 700).ok).toBe(true);
    expect(solar(lim + 0.001, 700).ok).toBe(false);
  });
  it("over capacity is rejected", () => {
    expect(solar(6.1, 2000, 6).ok).toBe(false);
  });
  it("wind above the power curve is rejected, on the curve passes", () => {
    const wind = (kWh: number, v: number) => checkReading({ tech: "wind", capacityKw: 1500, kWh, ghi: 0, wind80: v }, P);
    expect(powerCurveShare(2, P.windCurve)).toBe(0);
    expect(powerCurveShare(12, P.windCurve)).toBe(1);
    expect(powerCurveShare(30, P.windCurve)).toBe(0);
    expect(wind(1500 * powerCurveShare(5, P.windCurve), 5).ok).toBe(true);
    expect(wind(600, 5).ok).toBe(false);
    expect(wind(0.04, 1).ok).toBe(true); // noise floor
  });
});
