// A vendor-read plant's output right now, from the sign-up API (which asks Deye at most every 5 minutes).
// Not on-chain and not certified: the hourly reading on the meter topic is what gets certified. Parsed strictly.
import { AGENT_NAME, apiBase } from "./agents.ts";
import type { Net } from "./network.ts";

export interface LivePower {
  watts: number;
  at: string; // when the inverter last reported
}

export function parseLive(x: unknown): LivePower | null {
  const v = x as { watts?: unknown; at?: unknown };
  if (!v || typeof v.watts !== "number" || !Number.isFinite(v.watts) || v.watts < 0 || v.watts > 10_000_000) return null;
  if (typeof v.at !== "string" || !Number.isFinite(Date.parse(v.at))) return null;
  return { watts: Math.round(v.watts), at: new Date(v.at).toISOString() };
}

export async function fetchLivePower(net: Net, plant: string): Promise<LivePower | null> {
  if (!AGENT_NAME.test(plant)) return null;
  try {
    const r = await fetch(`${apiBase(net)}/api/live/${plant}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.ok ? parseLive(await r.json()) : null;
  } catch {
    return null;
  }
}

/** "3 min ago", "just now", "2 h ago". Pure. */
export function agoText(at: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/** 307 -> "0.31 kW", 2450 -> "2.45 kW". Pure. */
export const kwNow = (w: number) => `${(w / 1000).toFixed(2)} kW`;
