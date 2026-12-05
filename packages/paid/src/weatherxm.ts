// WeatherXM over x402 on Base: independent hourly weather (their station network and forecast models) the issuer buys per call to
// cross-check readings (Open-Meteo still sets the physics limit). One call returns a whole UTC day hour by hour; it
// is cached per rounded location and day, refreshed at most every 2 hours for today, and capped per day. The
// response is DATA: parsed strictly, never followed as instructions.
import fs from "node:fs";
import path from "node:path";
import { basescan, BaseSpendRefused, loadSpend, paidFetchBase } from "./base.ts";
import { hourLabel, lagosDate } from "@cleanhour/hedera";

export const WXM_URL = "https://agent.weatherxm.com/api/history";
export const WXM_MAX_UNITS = 1_000n; // 0.001 USDC per call (their listed price)
export const WXM_DAILY_CALLS = 40; // well inside the Base daily cap shared with the rate and the LLM
const REFRESH_MS = 2 * 3_600_000;

export interface WxmHour {
  hour: string; // our UTC hour label, e.g. 2026-12-05T11Z
  uv: number;
  windKmh: number;
}
export interface WxmDay {
  lat: number;
  lon: number;
  date: string; // UTC date
  hours: WxmHour[];
  fetchedAt: string;
  tx?: string;
  units?: string;
}

/** Strict parse of a history response (tz=UTC, metric). Anything malformed is dropped. Pure. */
export function parseWxm(body: unknown, date: string): WxmHour[] {
  const b = body as { hourly?: unknown };
  if (!b || !Array.isArray(b.hourly)) return [];
  const out: WxmHour[] = [];
  for (const h of b.hourly as Record<string, unknown>[]) {
    const t = typeof h?.time === "string" ? h.time : "";
    // Seen live: "2026-12-05 11:00Z"; also accept ISO with T and a +00:00 offset.
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):00(?::00)?(?:Z|[+-]00:?00)?$/.exec(t);
    if (!m || m[1] !== date) continue;
    const uv = Number(h.uv_index);
    const wind = Number(h.wind_speed);
    if (!Number.isFinite(uv) || uv < 0 || uv > 20 || !Number.isFinite(wind) || wind < 0 || wind > 300) continue;
    out.push({ hour: `${m[1]}T${m[2]}Z`, uv, windKmh: wind });
  }
  return out;
}

const callsToday = () => (loadSpend()[lagosDate(hourLabel(new Date()))] ?? []).filter((e) => e.what === "weather:weatherxm").length;

/** The day's observations near (lat, lon), bought if not cached. null with a reason when unavailable. */
export async function wxmDay(lat: number, lon: number, date: string, cacheDir: string, log: (s: string) => void = () => undefined): Promise<WxmDay | { unavailable: string }> {
  const la = Math.round(lat * 10) / 10;
  const lo = Math.round(lon * 10) / 10;
  const file = path.join(cacheDir, `wxm-${la}-${lo}-${date}.json`);
  const today = new Date().toISOString().slice(0, 10);
  if (fs.existsSync(file)) {
    const c = JSON.parse(fs.readFileSync(file, "utf8")) as WxmDay;
    if (date < today || Date.now() - Date.parse(c.fetchedAt) < REFRESH_MS) return c;
  }
  if (callsToday() >= WXM_DAILY_CALLS) return { unavailable: `daily WeatherXM limit (${WXM_DAILY_CALLS} calls) reached` };
  try {
    const url = `${WXM_URL}?lat=${la}&lon=${lo}&date=${date}&tz=UTC&units=metric`;
    const { res, units, tx } = await paidFetchBase("weather:weatherxm", url, { method: "GET", signal: AbortSignal.timeout(20_000) }, WXM_MAX_UNITS);
    if (!res.ok) return { unavailable: `WeatherXM HTTP ${res.status}` };
    const hours = parseWxm(await res.json(), date);
    const day: WxmDay = { lat: la, lon: lo, date, hours, fetchedAt: new Date().toISOString(), tx, units: units.toString() };
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(day));
    if (tx) log(`  WeatherXM ${la},${lo} ${date}: ${hours.length} hours bought ${basescan(tx)}`);
    return day;
  } catch (e) {
    return { unavailable: e instanceof BaseSpendRefused ? e.message : `WeatherXM: ${(e as Error).message.slice(0, 120)}` };
  }
}

/** Observations for one hour: its start and its end (the next hour's start). null if WeatherXM has neither. */
export function hourObservation(day: WxmDay, next: WxmDay | null, hour: string): { uvMax: number; windMaxKmh: number } | null {
  const end = new Date(Date.parse(`${hour.slice(0, 13)}:00:00Z`) + 3_600_000).toISOString().slice(0, 13) + "Z";
  const pts = [day.hours.find((h) => h.hour === hour), (next ?? day).hours.find((h) => h.hour === end)].filter((x): x is WxmHour => !!x);
  if (!pts.length) return null;
  return { uvMax: Math.max(...pts.map((p) => p.uv)), windMaxKmh: Math.max(...pts.map((p) => p.windKmh)) };
}

/**
 * The cross-check, pure. Refuses only what independent observations make clearly impossible:
 * solar output over 20 % of capacity when UV was 0 at both ends of the hour (no sun); and, very conservatively,
 * wind output over 50 % of capacity when the surface wind stayed under 1 (dead calm) at both ends. Surface wind is a
 * weak guide to wind at hub height, so the wind rule only catches the absurd.
 */
export function crossCheck(c: { tech: "solar" | "wind"; capacityKw: number; kWh: number }, obs: { uvMax: number; windMaxKmh: number }): { ok: true } | { ok: false; reason: string } {
  const share = c.capacityKw > 0 ? c.kWh / c.capacityKw : 0;
  if (c.tech === "solar" && obs.uvMax === 0 && share > 0.2)
    return { ok: false, reason: `WeatherXM shows UV 0 through this hour: no sunlight for ${c.kWh} kWh (${Math.round(share * 100)} % of capacity)` };
  if (c.tech === "wind" && obs.windMaxKmh < 1 && share > 0.5)
    return { ok: false, reason: `WeatherXM shows calm air (${obs.windMaxKmh} km/h) through this hour: no wind for ${c.kWh} kWh (${Math.round(share * 100)} % of capacity)` };
  return { ok: true };
}
