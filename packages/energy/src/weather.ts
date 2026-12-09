// Open-Meteo hourly weather, keyed by OUR hour labels (start of the UTC hour).
// Open-Meteo labels each value with the END of its hour; we request timezone=GMT and map with
// the same rule as packages/hedera/src/time.ts (toOpenMeteo/fromOpenMeteo are duplicated here as pure helpers).
import fs from "node:fs";
import path from "node:path";

export interface HourWeather {
  ghi: number; // W/m2, mean over the hour
  wind80: number; // m/s at 80 m
}

const HOUR_MS = 3_600_000;
/** Our "YYYY-MM-DDTHHZ" -> Open-Meteo GMT time "YYYY-MM-DDTHH:00" of the END of that hour. */
export function omTimeFor(label: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})Z$/.exec(label);
  if (!m) throw new Error(`bad hour label "${label}"`);
  const end = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]) + HOUR_MS);
  return `${end.toISOString().slice(0, 13)}:00`;
}

interface CacheFile {
  fetchedAt: string;
  times: string[];
  ghi: (number | null)[];
  wind80kmh: (number | null)[];
}

export interface WeatherOpts {
  cacheDir: string;
  now?: Date;
  fetchImpl?: typeof fetch;
}

const FINAL_AFTER_MS = 24 * HOUR_MS; // a date fully older than this is final
const TTL_MS = HOUR_MS;

async function fetchRange(lat: number, lon: number, start: string, end: string, f: typeof fetch) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&hourly=shortwave_radiation,wind_speed_80m&timezone=GMT&start_date=${start}&end_date=${end}`;
  let lastErr: unknown;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * i));
    try {
      const r = await f(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`open-meteo ${r.status}`);
      const j = (await r.json()) as { hourly: { time: string[]; shortwave_radiation: (number | null)[]; wind_speed_80m: (number | null)[] } };
      return j.hourly;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`open-meteo unreachable: ${(lastErr as Error)?.message}`);
}

/** Weather for each of our hour labels at (lat, lon). Cached per (location, GMT date). */
export async function weather(lat: number, lon: number, hours: string[], opts: WeatherOpts): Promise<Map<string, HourWeather>> {
  const now = opts.now ?? new Date();
  const f = opts.fetchImpl ?? fetch;
  const dir = path.join(opts.cacheDir, `${lat.toFixed(2)},${lon.toFixed(2)}`);
  const want = new Map(hours.map((h) => [h, omTimeFor(h)]));
  const dates = [...new Set([...want.values()].map((t) => t.slice(0, 10)))].sort();

  const byTime = new Map<string, HourWeather>();
  const stale: string[] = [];
  for (const d of dates) {
    const file = path.join(dir, `${d}.json`);
    const c: CacheFile | null = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    const final = Date.parse(`${d}T00:00:00Z`) + 24 * HOUR_MS + FINAL_AFTER_MS <= now.getTime();
    const fresh = c && (final ? c.ghi.every((x) => x !== null) : now.getTime() - Date.parse(c.fetchedAt) < TTL_MS);
    if (c && fresh) c.times.forEach((t, i) => byTime.set(t, { ghi: c.ghi[i] ?? 0, wind80: (c.wind80kmh[i] ?? 0) / 3.6 }));
    else stale.push(d);
  }
  if (stale.length) {
    const h = await fetchRange(lat, lon, stale[0], stale[stale.length - 1], f);
    fs.mkdirSync(dir, { recursive: true });
    for (const d of stale) {
      const idx = h.time.map((t, i) => [t, i] as const).filter(([t]) => t.startsWith(d));
      const c: CacheFile = {
        fetchedAt: now.toISOString(),
        times: idx.map(([t]) => t),
        ghi: idx.map(([, i]) => h.shortwave_radiation[i]),
        wind80kmh: idx.map(([, i]) => h.wind_speed_80m[i]),
      };
      fs.writeFileSync(path.join(dir, `${d}.json`), JSON.stringify(c));
      c.times.forEach((t, i) => byTime.set(t, { ghi: c.ghi[i] ?? 0, wind80: (c.wind80kmh[i] ?? 0) / 3.6 }));
    }
  }
  const out = new Map<string, HourWeather>();
  for (const [label, t] of want) {
    const w = byTime.get(t);
    if (!w) throw new Error(`no Open-Meteo value for ${label} (${t})`);
    out.set(label, w);
  }
  return out;
}

/**
 * Day-ahead forecast: what Open-Meteo forecast for each hour ONE DAY BEFORE (previous-runs API,
 * `_previous_day1`). The buyer plans with this, so a replayed day is planned without hindsight.
 * Cached per (location, GMT date); a date is final once it's in the past.
 */
export async function dayAheadWeather(lat: number, lon: number, hours: string[], opts: WeatherOpts): Promise<Map<string, HourWeather>> {
  const now = opts.now ?? new Date();
  const f = opts.fetchImpl ?? fetch;
  const dir = path.join(opts.cacheDir, "day-ahead", `${lat.toFixed(2)},${lon.toFixed(2)}`);
  const want = new Map(hours.map((h) => [h, omTimeFor(h)]));
  const dates = [...new Set([...want.values()].map((t) => t.slice(0, 10)))].sort();
  const byTime = new Map<string, HourWeather>();
  for (const d of dates) {
    const file = path.join(dir, `${d}.json`);
    let c: { fetchedAt: string; times: string[]; ghi: (number | null)[]; wind80: (number | null)[] } | null = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    const final = Date.parse(`${d}T00:00:00Z`) + 24 * HOUR_MS <= now.getTime();
    if (!c || (!final && now.getTime() - Date.parse(c.fetchedAt) > TTL_MS)) {
      const url =
        `https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&hourly=shortwave_radiation_previous_day1,wind_speed_80m_previous_day1&timezone=GMT&wind_speed_unit=ms&start_date=${d}&end_date=${d}`;
      let j: { hourly?: { time: string[]; shortwave_radiation_previous_day1: (number | null)[]; wind_speed_80m_previous_day1: (number | null)[] } } | null = null;
      let why = "";
      for (let i = 0; i < 3 && !j; i++) {
        if (i) await new Promise((r) => setTimeout(r, 1000 * i));
        try {
          const r = await f(url, { signal: AbortSignal.timeout(10_000) });
          if (r.ok) j = await r.json();
          else why = `HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 160)}`;
        } catch (e) {
          why = (e as Error).message;
        }
      }
      if (!j?.hourly) throw new Error(`open-meteo day-ahead unreachable for ${d} at ${lat},${lon} (${why || "no hourly data"})`);
      c = { fetchedAt: now.toISOString(), times: j.hourly.time, ghi: j.hourly.shortwave_radiation_previous_day1, wind80: j.hourly.wind_speed_80m_previous_day1 };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(c));
    }
    c.times.forEach((t, i) => byTime.set(t, { ghi: c!.ghi[i] ?? 0, wind80: c!.wind80[i] ?? 0 }));
  }
  const out = new Map<string, HourWeather>();
  for (const [label, t] of want) {
    const w = byTime.get(t);
    if (!w) throw new Error(`no day-ahead value for ${label} (${t})`);
    out.set(label, w);
  }
  return out;
}
