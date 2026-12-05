// Readings a plant's owner pushed from their own meter (self-reported, test money only). Written by the sign-up service when
// a request with the plant's token arrives; read by the plant's seller agent, which posts them to the meter topic.
// One value per plant-hour: a second push for the same hour is refused, never overwrites.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg } from "./config.ts";

type Store = Record<string, { kWh: number; at: string }>; // by hour label

const file = (plant: string) => path.join(ROOT, "state", cfg.network, "push", `${plant}.json`);
const load = (plant: string): Store => (fs.existsSync(file(plant)) ? JSON.parse(fs.readFileSync(file(plant), "utf8")) : {});

export function pushedReading(plant: string, hour: string): { kWh: number; at: string } | null {
  return load(plant)[hour] ?? null;
}

/** false if this hour already has a value (kept as it was). */
export function savePushed(plant: string, hour: string, kWh: number, now = new Date()): boolean {
  const s = load(plant);
  if (s[hour]) return false;
  s[hour] = { kWh, at: now.toISOString() };
  // Keep the last 30 days only.
  const keys = Object.keys(s).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 720))) delete s[k];
  fs.mkdirSync(path.dirname(file(plant)), { recursive: true });
  const tmp = `${file(plant)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, file(plant));
  return true;
}
