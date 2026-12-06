// "Live now" for a vendor-read plant: its inverter's output this minute, straight from Deye. Not on-chain and not
// certified (the hourly reading is). Deye allows us ~100k calls a month, so one call per plant per 5 minutes at most,
// cached in a file both networks' APIs share (same station, same budget), and only when someone is looking.
// The response carries watts and times only, never the station id.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg, plantRecord } from "@cleanhour/hedera";
import { stationLatest } from "../../seller/src/deye.ts";

export const LIVE_EVERY_MS = 5 * 60_000;
const dir = path.join(ROOT, "state", "deye");

export interface LivePower {
  plant: string;
  watts: number;
  at: string; // when the inverter last reported to Deye
  fetchedAt: string; // when we asked Deye
}

/** Which Deye station a plant reads, or null if it has no vendor meter. "" = the fleet roof's station from .env. */
export function stationOf(name: string): string | null {
  const fleet = cfg.plants[name];
  if (fleet) return fleet.simulated ? null : "";
  const r = plantRecord(name);
  return r?.status === "active" && r.meter.source === "deye" && r.meter.stationId ? r.meter.stationId : null;
}

/** Fresh enough to serve without asking Deye again. Pure. */
export const isFresh = (c: { fetchedAt: string } | null, now = Date.now()) => !!c && now - Date.parse(c.fetchedAt) < LIVE_EVERY_MS;

const inflight = new Map<string, Promise<LivePower | null>>();

export async function livePower(name: string): Promise<LivePower | null> {
  const station = stationOf(name);
  if (station === null) return null;
  const file = path.join(dir, `live-${name}.json`);
  const read = (): LivePower | null => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as LivePower;
    } catch {
      return null;
    }
  };
  const cached = read();
  if (isFresh(cached)) return cached;
  let p = inflight.get(name);
  if (!p) {
    p = (async () => {
      try {
        const now = await stationLatest(station || undefined);
        if (!now) return cached;
        const v: LivePower = { plant: name, watts: now.watts, at: now.at, fetchedAt: new Date().toISOString() };
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(v));
        return v;
      } catch (e) {
        console.log(`live power ${name}: ${(e as Error).message.slice(0, 120)}`);
        // Don't retry Deye on every view while it's failing: mark the old value as just checked.
        if (cached) fs.writeFileSync(file, JSON.stringify({ ...cached, fetchedAt: new Date().toISOString() }));
        return cached;
      } finally {
        inflight.delete(name);
      }
    })();
    inflight.set(name, p);
  }
  return p;
}
