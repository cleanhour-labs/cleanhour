// USD amounts as bigint units (6 decimals). No floats anywhere near money.
export const USD_DECIMALS = 6;
const SCALE = 10n ** BigInt(USD_DECIMALS);

export function toUnits(usd: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usd.trim());
  if (!m) throw new Error(`bad USD amount "${usd}" (max ${USD_DECIMALS} decimals, no sign)`);
  return BigInt(m[1]) * SCALE + BigInt((m[2] ?? "").padEnd(USD_DECIMALS, "0"));
}

export function fromUnits(units: bigint): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const frac = (abs % SCALE).toString().padStart(USD_DECIMALS, "0");
  return `${neg ? "-" : ""}${abs / SCALE}.${frac}`;
}

/** kWh as a 3-decimal string, the form used in certificate metadata. */
export function formatKwh(kwh: number): string {
  if (!Number.isFinite(kwh) || kwh < 0) throw new Error(`bad kWh ${kwh}`);
  return kwh.toFixed(3);
}

export function kwhToWh(kwh: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(kwh);
  if (!m) throw new Error(`bad kWh "${kwh}" (max 3 decimals)`);
  return BigInt(m[1]) * 1000n + BigInt((m[2] ?? "").padEnd(3, "0"));
}

/** Price in USD units for `kwh` at `usdPerMWh`, rounded half up. */
export function priceUnits(kwh: string, usdPerMWh: string): bigint {
  const wh = kwhToWh(kwh);
  return (wh * toUnits(usdPerMWh) + 500_000n) / 1_000_000n; // 1 MWh = 1e6 Wh
}
