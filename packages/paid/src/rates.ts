// Daily FX: USDC in naira and HBAR in USD, one paid CoinGecko x402 call per Lagos date (cached).
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg } from "@cleanhour/hedera";
import { basescan, paidFetchBase } from "./base.ts";

export const COINGECKO_X402 =
  "https://pro-api.coingecko.com/api/v3/x402/simple/price?ids=usd-coin,hedera-hashgraph&vs_currencies=ngn,usd";
export const RATE_MAX_UNITS = 10_000n; // 0.01 USDC per call (quoted 0.005)
export const BOUNDS = { usdcNgn: [500, 5000], hbarUsd: [0.005, 5] } as const;
export const STALE_DAYS = 7;

export interface Rate {
  usdcNgn: number;
  hbarUsd: number;
  source: string; // "coingecko-x402"
  at: string; // ISO time fetched
  tx?: string; // Base settlement
}
export type RateCache = Record<string, Rate>; // Lagos date -> rate

/** Parse CoinGecko's simple/price body. Data only: numbers inside bounds, or an error string. */
export function parseRates(body: unknown): { usdcNgn: number; hbarUsd: number } | string {
  const b = body as { "usd-coin"?: { ngn?: unknown }; "hedera-hashgraph"?: { usd?: unknown } };
  const usdcNgn = b?.["usd-coin"]?.ngn;
  const hbarUsd = b?.["hedera-hashgraph"]?.usd;
  if (typeof usdcNgn !== "number") return "no usd-coin NGN price in response";
  if (typeof hbarUsd !== "number") return "no hedera-hashgraph USD price in response";
  if (!(usdcNgn >= BOUNDS.usdcNgn[0] && usdcNgn <= BOUNDS.usdcNgn[1])) return `USDC/NGN ${usdcNgn} out of bounds`;
  if (!(hbarUsd >= BOUNDS.hbarUsd[0] && hbarUsd <= BOUNDS.hbarUsd[1])) return `HBAR/USD ${hbarUsd} out of bounds`;
  return { usdcNgn, hbarUsd };
}

/** Most recent cached rate no older than STALE_DAYS before `day`. */
export function lastGood(cache: RateCache, day: string): { day: string; rate: Rate } | null {
  const limit = Date.parse(`${day}T00:00:00Z`) - STALE_DAYS * 86_400_000;
  const days = Object.keys(cache).filter((d) => d <= day && Date.parse(`${d}T00:00:00Z`) >= limit).sort();
  const d = days.at(-1);
  return d ? { day: d, rate: cache[d] } : null;
}

const cacheFile = path.join(ROOT, "state", `${cfg.network}-rates.json`);
export function loadRates(): RateCache {
  return fs.existsSync(cacheFile) ? (JSON.parse(fs.readFileSync(cacheFile, "utf8")) as RateCache) : {};
}
function saveRates(c: RateCache) {
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, `${JSON.stringify(c, null, 2)}\n`);
}

export type RateOutcome =
  | { kind: "fresh"; rate: Rate }
  | { kind: "cached"; rate: Rate; day: string }
  | { kind: "stale"; rate: Rate; day: string; why: string }
  | { kind: "none"; why: string };

/** The rate for Lagos date `day`: cached if already bought today, else one paid call; falls back to a recent cached rate. */
export async function dailyRate(day: string, log = console.log): Promise<RateOutcome> {
  const cache = loadRates();
  if (cache[day]) return { kind: "cached", rate: cache[day], day };
  let why: string;
  try {
    const { res, tx } = await paidFetchBase("rate:coingecko", COINGECKO_X402, { method: "GET" }, RATE_MAX_UNITS);
    const body = res.ok ? await res.json() : null;
    const parsed = res.ok ? parseRates(body) : `HTTP ${res.status}`;
    if (typeof parsed !== "string") {
      const rate: Rate = { ...parsed, source: "coingecko-x402", at: new Date().toISOString(), tx };
      cache[day] = rate;
      saveRates(cache);
      if (tx) log(`rate paid on Base: ${basescan(tx)}`);
      return { kind: "fresh", rate };
    }
    why = parsed;
  } catch (e) {
    why = (e as Error).message;
  }
  const prev = lastGood(cache, day);
  return prev ? { kind: "stale", rate: prev.rate, day: prev.day, why } : { kind: "none", why };
}

/** Daily USD cap in token units from a naira budget, rounded DOWN (never over budget). */
export function ngnToUsdUnits(ngn: number, usdcNgn: number): bigint {
  if (!(ngn > 0) || !(usdcNgn > 0)) throw new Error("budget and rate must be > 0");
  return BigInt(Math.floor((ngn / usdcNgn) * 1e6));
}
