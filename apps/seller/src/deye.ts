// DeyeCloud read-only client for the real roof. Credentials and station id stay in .env and are never logged or posted.
import fs from "node:fs";
import path from "node:path";
import { ROOT, hourEnd, parseHour } from "@cleanhour/hedera";
import type { Frame } from "@cleanhour/energy";

const BASE = "https://eu1-developer.deyecloud.com/v1.0";
const OK = "1000000"; // errors come back as HTTP 200 with another code
const cacheDir = path.join(ROOT, "state", "deye");
let token: { value: string; at: number } | null = null;

function env(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} missing from .env`);
  return v;
}

async function post<T>(p: string, body: unknown, auth: boolean): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * i));
    try {
      const r = await fetch(`${BASE}${p}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${await accessToken()}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const j = (await r.json()) as T & { code?: string; msg?: string };
      if (String(j.code) !== OK) throw new Error(`deye ${p.split("?")[0]} code ${j.code} ${String(j.msg ?? "").slice(0, 120)}`.trim()); // no query string (app id) in logs
      return j;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`deye unreachable: ${(lastErr as Error)?.message}`);
}

async function accessToken(): Promise<string> {
  if (token && Date.now() - token.at < 30 * 60_000) return token.value;
  const j = await post<{ accessToken: string }>(
    `/account/token?appId=${encodeURIComponent(env("DEYE_APP_ID"))}`,
    { email: env("DEYE_EMAIL"), password: env("DEYE_PASSWORD_SHA256"), appSecret: env("DEYE_APP_SECRET") },
    false,
  );
  token = { value: j.accessToken, at: Date.now() };
  return token.value;
}

/** generationPower frames covering one hour (plus 10 min after, to size the last frame). Cached once the hour is well past. */
export async function roofFrames(hour: string, now = new Date(), stationId?: string): Promise<Frame[]> {
  if (stationId !== undefined && !/^\d{1,12}$/.test(stationId)) throw new Error("bad Deye station id");
  const file = path.join(cacheDir, stationId ? `${stationId}-${hour}.json` : `${hour}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const start = parseHour(hour).getTime() / 1000;
  const end = hourEnd(hour).getTime() / 1000 + 600;
  const j = await post<{ stationDataItems?: { timeStamp: number; generationPower: number | null }[] }>(
    "/station/history/power",
    { stationId: Number(stationId ?? env("DEYE_STATION_ID")), startTimestamp: start, endTimestamp: end },
    true,
  );
  const frames = (j.stationDataItems ?? []).filter((r) => r.generationPower !== null).map((r) => ({ ts: r.timeStamp, w: r.generationPower as number }));
  if (now.getTime() / 1000 > end + 900) {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(frames));
  }
  return frames;
}

/** The station's output right now (watts) and when Deye last heard from the inverter. One API call: callers cache it. */
export async function stationLatest(stationId?: string): Promise<{ watts: number; at: string } | null> {
  if (stationId !== undefined && !/^\d{1,12}$/.test(stationId)) throw new Error("bad Deye station id");
  const j = await post<{ generationPower?: number | null; lastUpdateTime?: number | null }>("/station/latest", { stationId: Number(stationId ?? env("DEYE_STATION_ID")) }, true);
  const w = Number(j.generationPower);
  const t = Number(j.lastUpdateTime);
  if (!Number.isFinite(w) || w < 0 || w > 10_000_000 || !Number.isFinite(t) || t <= 0) return null;
  return { watts: Math.round(w), at: new Date(t < 1e12 ? t * 1000 : t).toISOString() };
}
