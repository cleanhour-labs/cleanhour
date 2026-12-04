import { cfg, formatKwh, parseHour, physics, type Reading } from "@cleanhour/hedera";
import { integrateFrames, simSolarKwh, simWindKwh, type HourWeather } from "@cleanhour/energy";
import { roofFrames } from "./deye.ts";

export interface ReadingOpts {
  weather: Map<string, HourWeather>; // for this plant's location
  dishonest: boolean;
}

/** One hour's reading for a plant. Sims follow the weather; the roof integrates real Deye frames. */
export async function computeReading(plant: string, hour: string, o: ReadingOpts): Promise<Reading> {
  const spec = cfg.plants[plant];
  if (!spec) throw new Error(`unknown plant ${plant}`);
  let kWh: number;
  let coveredSec = 3600;
  let source: Reading["source"] = "sim";
  if (!spec.simulated) {
    const r = integrateFrames(await roofFrames(hour), parseHour(hour).getTime() / 1000);
    kWh = r.kWh;
    coveredSec = r.coveredSec;
    source = "deye";
  } else {
    const w = o.weather.get(hour);
    if (!w) throw new Error(`no weather for ${plant} ${hour}`);
    if (spec.tech === "solar") {
      kWh = simSolarKwh(spec.capacityKw, w.ghi, physics.simPerformanceRatio);
      if (o.dishonest && w.ghi <= 0) kWh = spec.capacityKw * physics.dishonestNightShare; // the demo's lie
    } else {
      kWh = simWindKwh(spec.capacityKw, w.wind80, physics.windCurve);
    }
  }
  const k = formatKwh(kWh);
  return { v: 1, plant, hour, kWh: k, avgW: Math.round(Number(k) * 1000), source, coveredSec };
}
