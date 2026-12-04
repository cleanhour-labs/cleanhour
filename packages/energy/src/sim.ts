import { powerCurveShare, type PhysicsParams } from "./physics.ts";

export const simSolarKwh = (capacityKw: number, ghi: number, performanceRatio: number) => capacityKw * (Math.max(ghi, 0) / 1000) * performanceRatio;

export const simWindKwh = (capacityKw: number, wind80: number, curve: PhysicsParams["windCurve"]) => capacityKw * powerCurveShare(wind80, curve);

export interface Frame {
  ts: number; // unix seconds
  w: number; // watts
}

/**
 * Energy in [hourStart, hourStart + 3600) from 5-minute power frames: each frame counts for the gap to the
 * next frame, capped at 600 s and at the end of the hour (the last frame counts 300 s). Negative power = 0.
 */
export function integrateFrames(frames: Frame[], hourStartSec: number): { kWh: number; coveredSec: number } {
  const end = hourStartSec + 3600;
  const sorted = [...frames].sort((a, b) => a.ts - b.ts);
  let ws = 0; // watt-seconds, divided once at the end
  let covered = 0;
  sorted.forEach((f, i) => {
    if (f.ts < hourStartSec || f.ts >= end) return;
    const next = sorted[i + 1]?.ts ?? f.ts + 300;
    const dt = Math.min(next - f.ts, 600, end - f.ts);
    if (dt <= 0) return;
    ws += Math.max(f.w, 0) * dt;
    covered += dt;
  });
  return { kWh: ws / 3.6e6, coveredSec: covered };
}
