// Physics checks the issuer runs before minting. One formula per technology, with a noise floor; no separate night rule.

export interface PhysicsParams {
  solarTolerance: number;
  windTolerance: number;
  noiseFloorKw: number;
  windCurve: { cutIn: number; rated: number; cutOut: number };
}

/** Share of rated power (0..1) at wind speed v (m/s): cubic between cut-in and rated, zero past cut-out. */
export function powerCurveShare(v: number, c: PhysicsParams["windCurve"]): number {
  if (!(v >= c.cutIn) || v >= c.cutOut) return 0;
  if (v >= c.rated) return 1;
  return (v ** 3 - c.cutIn ** 3) / (c.rated ** 3 - c.cutIn ** 3);
}

export const solarLimitKw = (capacityKw: number, ghi: number, p: PhysicsParams) =>
  capacityKw * (Math.max(ghi, 0) / 1000) * p.solarTolerance + p.noiseFloorKw;

export const windLimitKw = (capacityKw: number, wind80: number, p: PhysicsParams) =>
  capacityKw * powerCurveShare(wind80, p.windCurve) * p.windTolerance + p.noiseFloorKw;

export interface CheckInput {
  tech: "solar" | "wind";
  capacityKw: number;
  kWh: number; // over one hour, so average kW == kWh
  ghi: number;
  wind80: number;
}

export type CheckResult = { ok: true; avgKw: number; limitKw: number } | { ok: false; avgKw: number; limitKw: number; reason: string };

export function checkReading(x: CheckInput, p: PhysicsParams): CheckResult {
  const avgKw = x.kWh;
  if (!(avgKw >= 0)) return { ok: false, avgKw, limitKw: 0, reason: "invalid energy" };
  if (avgKw > x.capacityKw) return { ok: false, avgKw, limitKw: x.capacityKw, reason: `over capacity: ${avgKw} kW > ${x.capacityKw} kW` };
  const limitKw = x.tech === "solar" ? solarLimitKw(x.capacityKw, x.ghi, p) : windLimitKw(x.capacityKw, x.wind80, p);
  if (avgKw > limitKw) {
    const why = x.tech === "solar" ? `GHI ${x.ghi} W/m2` : `wind ${x.wind80.toFixed(1)} m/s`;
    return { ok: false, avgKw, limitKw, reason: `${x.tech} output ${avgKw.toFixed(3)} kW above physical limit ${limitKw.toFixed(3)} kW (${why})` };
  }
  return { ok: true, avgKw, limitKw };
}
