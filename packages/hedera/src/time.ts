// The one place that knows the hour convention.
// Our label = START of the hour in UTC: "2026-12-04T12Z" = 12:00-13:00 UTC = 13:00-14:00 Lagos.
// Open-Meteo labels each value with the END of its hour: its 13:00 UTC value is our 12Z.

const LABEL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})Z$/;
const OPEN_METEO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const HOUR_MS = 3_600_000;
export const LAGOS_OFFSET_SECONDS = 3600;

/** Label of the hour that contains `d` (floored to the start, UTC). */
export function hourLabel(d: Date): string {
  if (Number.isNaN(d.getTime())) throw new Error("invalid date");
  return `${d.toISOString().slice(0, 13)}Z`;
}

/** Start of the labelled hour. Throws on anything that isn't an exact label. */
export function parseHour(label: string): Date {
  const m = LABEL.exec(label);
  if (!m) throw new Error(`bad hour label "${label}" (want YYYY-MM-DDTHHZ)`);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]));
  if (hourLabel(d) !== label) throw new Error(`bad hour label "${label}"`);
  return d;
}

export function hourEnd(label: string): Date {
  return new Date(parseHour(label).getTime() + HOUR_MS);
}

export function addHours(label: string, n: number): string {
  return hourLabel(new Date(parseHour(label).getTime() + n * HOUR_MS));
}

/** True once the whole hour is in the past. */
export function isComplete(label: string, now: Date = new Date()): boolean {
  return hourEnd(label).getTime() <= now.getTime();
}

/**
 * Map an Open-Meteo hourly time (local "YYYY-MM-DDTHH:00", value = mean of the PRECEDING hour)
 * to our label. `utcOffsetSeconds` is Open-Meteo's `utc_offset_seconds`.
 */
export function fromOpenMeteo(time: string, utcOffsetSeconds: number): string {
  const m = OPEN_METEO.exec(time);
  if (!m || m[5] !== "00") throw new Error(`bad Open-Meteo time "${time}"`);
  const endUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]) - utcOffsetSeconds * 1000;
  return hourLabel(new Date(endUtc - HOUR_MS));
}

/** Inverse of fromOpenMeteo: the Open-Meteo local time whose value covers our hour. */
export function toOpenMeteo(label: string, utcOffsetSeconds: number): string {
  const end = new Date(hourEnd(label).getTime() + utcOffsetSeconds * 1000);
  return `${end.toISOString().slice(0, 13)}:00`;
}

/** Lagos wall-clock range for UI, e.g. "13:00-14:00". */
export function lagosRange(label: string): string {
  const start = new Date(parseHour(label).getTime() + LAGOS_OFFSET_SECONDS * 1000);
  const end = new Date(start.getTime() + HOUR_MS);
  const hh = (d: Date) => `${d.toISOString().slice(11, 13)}:00`;
  return `${hh(start)}-${hh(end)}`;
}

/** Lagos calendar date of the hour's start, e.g. "2026-12-04". */
export function lagosDate(label: string): string {
  return new Date(parseHour(label).getTime() + LAGOS_OFFSET_SECONDS * 1000).toISOString().slice(0, 10);
}

/** The 24 hour labels of a Lagos calendar day, e.g. "2026-12-03" -> 2026-12-02T23Z .. 2026-12-03T22Z. */
export function lagosDayHours(date: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date "${date}" (want YYYY-MM-DD)`);
  const start = Date.parse(`${date}T00:00:00Z`) - LAGOS_OFFSET_SECONDS * 1000;
  if (Number.isNaN(start)) throw new Error(`bad date "${date}"`);
  return Array.from({ length: 24 }, (_, i) => hourLabel(new Date(start + i * HOUR_MS)));
}
