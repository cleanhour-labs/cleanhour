import { describe, expect, it } from "vitest";
import { checkCharge, checkDischarge, socNow, type StorageLedger } from "../src/storage.ts";
import type { StorageSpec } from "../src/config.ts";

const spec: StorageSpec = { tech: "storage", capacityKwh: 600, maxKw: 300, efficiency: 0.88, premium: 1.6, lat: 0, lon: 0, place: "x", zone: "NG-LAGOS" };
const now = new Date("2026-12-04T00:00:00Z");
const isStorage = (p: string) => p === "battery-sim";
const empty = (): StorageLedger => ({ plant: "battery-sim", charges: [], discharges: [] });
const credit = (l: StorageLedger, hour: string, kWh: number, serial: number) =>
  l.charges.push({ serials: [serial], certHours: [hour], certKwh: [kWh], kWh, stored: kWh * 0.88, status: "credited" });

describe("storage: the issuer's state of charge", () => {
  it("charge 300 kWh stores 264 (efficiency 0.88)", () => {
    const l = empty();
    credit(l, "2026-12-03T10Z", 300, 1);
    expect(socNow(l)).toBe(264);
  });
  it("discharge within SoC passes, above it is refused", () => {
    const l = empty();
    credit(l, "2026-12-03T10Z", 300, 1);
    expect(checkDischarge(l, "2026-12-03T17Z", 300, spec, now)).toMatch(/only 264 kWh/);
    const ok = checkDischarge(l, "2026-12-03T17Z", 264, spec, now);
    expect(typeof ok).toBe("object");
    expect(typeof ok !== "string" && ok.sources).toEqual([{ charge: 0, kWh: 264, serials: [1], certHours: ["2026-12-03T10Z"] }]);
  });
  it("no discharge from energy charged in the same or a later hour", () => {
    const l = empty();
    credit(l, "2026-12-03T17Z", 100, 1);
    expect(checkDischarge(l, "2026-12-03T17Z", 50, spec, now)).toMatch(/only 0 kWh/);
  });
  it("rate and capacity limits; one discharge per hour; hours in order", () => {
    const l = empty();
    credit(l, "2026-12-03T10Z", 300, 1);
    credit(l, "2026-12-03T11Z", 300, 2);
    expect(checkDischarge(l, "2026-12-03T17Z", 301, spec, now)).toMatch(/exceeds 300 kW/);
    l.discharges.push({ hour: "2026-12-03T18Z", kWh: 100, sources: [{ charge: 0, kWh: 100, serials: [1], certHours: ["2026-12-03T10Z"] }], status: "minted" });
    expect(checkDischarge(l, "2026-12-03T18Z", 50, spec, now)).toMatch(/already discharged/);
    expect(checkDischarge(l, "2026-12-03T17Z", 50, spec, now)).toMatch(/later hour/);
    expect(checkCharge(l, [{ serial: 3, plant: "solar-sim", hour: "2026-12-03T12Z", kWh: 200 }], spec, isStorage, now)).toMatch(/more than 528/);
    expect(checkCharge(l, [{ serial: 3, plant: "solar-sim", hour: "2026-12-03T10Z", kWh: 10 }], spec, isStorage, now)).toMatch(/exceeds 300 kW/);
  });
  it("FIFO: a discharge draws on the oldest charge first, across charges", () => {
    const l = empty();
    credit(l, "2026-12-03T10Z", 100, 1); // 88 stored
    credit(l, "2026-12-03T11Z", 300, 2); // 264 stored
    const r = checkDischarge(l, "2026-12-03T17Z", 200, spec, now);
    expect(typeof r !== "string" && r.sources.map((s) => [s.charge, s.kWh])).toEqual([[0, 88], [1, 112]]);
  });
  it("storage can't be recharged with its own output; no double charge; hour must be complete", () => {
    const l = empty();
    expect(checkCharge(l, [{ serial: 9, plant: "battery-sim", hour: "2026-12-03T18Z", kWh: 100 }], spec, isStorage, now)).toMatch(/can't be recharged/);
    credit(l, "2026-12-03T10Z", 100, 1);
    expect(checkCharge(l, [{ serial: 1, plant: "solar-sim", hour: "2026-12-03T10Z", kWh: 100 }], spec, isStorage, now)).toMatch(/already charged/);
    expect(checkCharge(l, [{ serial: 5, plant: "solar-sim", hour: "2026-12-04T00Z", kWh: 100 }], spec, isStorage, now)).toMatch(/not complete/);
  });
});
