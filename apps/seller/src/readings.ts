import { formatKwh, parseHour, physics, plantRecord, plantSource, plantSpec, pushedReading, type Reading } from "@cleanhour/hedera";
import { integrateFrames, simSolarKwh, simWindKwh, type HourWeather } from "@cleanhour/energy";
import { roofFrames } from "./deye.ts";


export interface ReadingOpts {
  weather: Map<string, HourWeather>; // for this plant's location
  dishonest: boolean;
}

/**
 * One hour's reading for a plant. Sims follow the weather; Deye plants integrate real inverter frames (the roof, or a
 * station its owner shared with us); push plants use what the owner's meter sent (self-reported). null = no data yet.
 */
export async function computeReading(plant: string, hour: string, o: ReadingOpts): Promise<Reading | null> {
  const spec = plantSpec(plant);
  const src = plantSource(plant);
  if (!spec || !src) throw new Error(`unknown plant ${plant}`);
  let kWh: number;
  let coveredSec = 3600;
  let source: Reading["source"] = src;
  if (src === "push") {
    const p = pushedReading(plant, hour);
    if (!p) return null; // nothing sent for this hour (yet)
    kWh = p.kWh;
  } else if (src === "deye") {
    const r = integrateFrames(await roofFrames(hour, new Date(), plantRecord(plant)?.meter.stationId), parseHour(hour).getTime() / 1000);
    kWh = r.kWh;
    coveredSec = r.coveredSec;
  } else if (src === "enode") {
    throw new Error("enode meters are not connected on this server");
  } else {
    source = "sim";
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
