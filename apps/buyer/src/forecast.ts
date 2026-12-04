// What the buyer expects each plant to offer, per hour, from the DAY-AHEAD forecast (no hindsight).
// Plants come from their ENS records (tech, capacity, location); output uses the same public models as the sims;
// the real roof gets a curtailed estimate. Priced with the seller's published rule, split into <= 100 kWh chunks.
import path from "node:path";
import { ROOT, cfg, chunkKwh, formatKwh, market, physics } from "@cleanhour/hedera";
import { dayAheadWeather, simSolarKwh, simWindKwh } from "@cleanhour/energy";
import { priceOffer } from "@cleanhour/market";
import type { Chunk } from "./plan.ts";

export interface PlantInfo {
  plant: string;
  tech: "solar" | "wind";
  capacityKw: number;
  lat: number;
  lon: number;
  simulated: boolean;
}

/** The real roof's battery is usually full by mid-morning, so it covers only the house load (RESULTS.md follow-up C). */
const ROOF_CURTAILED_SHARE = 0.05;
const cacheDir = path.join(ROOT, "state", "weather");

export function forecastKwh(p: PlantInfo, ghi: number, wind80: number): number {
  if (p.tech === "wind") return simWindKwh(p.capacityKw, wind80, physics.windCurve);
  return p.simulated ? simSolarKwh(p.capacityKw, ghi, physics.simPerformanceRatio) : (p.capacityKw * Math.max(0, ghi)) / 1000 * ROOF_CURTAILED_SHARE;
}

/** Pure: per-hour kWh per plant → priced chunks per hour (the seller's scarcity rule, best-so-far within the day). */
export function forecastChunks(hours: string[], perPlant: Record<string, number[]>): Chunk[][] {
  const best: Record<string, number> = {};
  return hours.map((h, i) => {
    const out: Chunk[] = [];
    for (const [plant, series] of Object.entries(perPlant)) {
      const kWh = formatKwh(Math.max(0, series[i] ?? 0));
      if (Number(kWh) * 1000 < physics.sellerZeroBelowW) continue; // the seller doesn't certify noise
      best[plant] = Math.max(best[plant] ?? 0, Number(kWh));
      chunkKwh(kWh, cfg.certChunkKwh).forEach((c, n) => {
        const p = priceOffer(c, best[plant], cfg.usdPerMWh, Number(kWh));
        out.push({ key: `forecast:${plant}:${h}:${n}`, plant, kWh: Number(c), units: p.units });
      });
    }
    return out;
  });
}

export async function forecastSupply(hours: string[], plants: PlantInfo[]): Promise<Chunk[][]> {
  const perPlant: Record<string, number[]> = {};
  for (const p of plants) {
    const wx = await dayAheadWeather(p.lat, p.lon, hours, { cacheDir });
    perPlant[p.plant] = hours.map((h) => forecastKwh(p, wx.get(h)!.ghi, wx.get(h)!.wind80));
  }
  return forecastChunks(hours, perPlant);
}

export const _forTests = { ROOF_CURTAILED_SHARE, scarce: market.scarceShare };
