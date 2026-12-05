import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ROOT, cfg, pushedReading, savePushed, plantSpec, plantSeller, savePlant, clearPlantCache, agentsDir, type PlantRecord } from "@cleanhour/hedera";
import { parsePlant, pushTokenHash } from "../src/plants.ts";

const ok = { name: "ade-roof", tech: "solar", capacityKw: 5, lat: 6.4321, lon: 3.4567, place: "Lekki", source: "push" };

describe("plant sign-up input", () => {
  it("accepts a Lagos rooftop and rounds its location to 2 decimals (privacy)", () => {
    const p = parsePlant(ok);
    expect([p.lat, p.lon]).toEqual([6.43, 3.46]);
  });
  it("refuses: outside the Lagos zone, too big, reserved or bad names, unknown meter, Deye without a station", () => {
    expect(() => parsePlant({ ...ok, lat: 9.07, lon: 7.4 })).toThrow(/Lagos zone/);
    expect(() => parsePlant({ ...ok, capacityKw: 50_000 })).toThrow(/size/);
    expect(() => parsePlant({ ...ok, name: "roof-lagos" })).toThrow(/reserved/);
    expect(() => parsePlant({ ...ok, name: "Bad Name" })).toThrow(/name/);
    expect(() => parsePlant({ ...ok, source: "wishful" })).toThrow(/meter/);
    expect(() => parsePlant({ ...ok, source: "deye" })).toThrow(/station/);
  });
  it("push tokens are stored hashed: the hash never equals the token", () => {
    expect(pushTokenHash("abc")).not.toContain("abc");
    expect(pushTokenHash("abc")).toBe(pushTokenHash("abc"));
  });
});

describe("push meter store", () => {
  const plant = `t-push-${process.pid}`;
  afterAll(() => fs.rmSync(path.join(ROOT, "state", cfg.network, "push", `${plant}.json`), { force: true }));
  it("one reading per plant-hour: a second push never overwrites", () => {
    expect(savePushed(plant, "2026-12-05T10Z", 2.5)).toBe(true);
    expect(savePushed(plant, "2026-12-05T10Z", 9)).toBe(false);
    expect(pushedReading(plant, "2026-12-05T10Z")?.kWh).toBe(2.5);
  });
});

describe("plant lookup", () => {
  const name = `t-plant-${process.pid}`;
  afterAll(() => {
    fs.rmSync(path.join(agentsDir(), `${name}.json`), { force: true });
    clearPlantCache();
  });
  it("a signed-up plant is known once active, with its own seller; fleet plants keep theirs", () => {
    const rec: PlantRecord = { v: 1, name, role: "seller", owner: "x", createdAt: new Date().toISOString(), status: "creating", spec: { tech: "solar", capacityKw: 5, simulated: false, lat: 6.43, lon: 3.46, place: "Lekki", zone: "NG-LAGOS" }, meter: { source: "push" }, accounts: { seller: "0.0.999" }, txs: {} };
    savePlant(rec);
    expect(plantSpec(name)).toBeUndefined(); // not active yet
    savePlant({ ...rec, status: "active" });
    expect(plantSpec(name)?.capacityKw).toBe(5);
    expect(plantSeller(name)).toBe("0.0.999");
    expect(plantSpec("roof-lagos")).toBeDefined();
  });
});
