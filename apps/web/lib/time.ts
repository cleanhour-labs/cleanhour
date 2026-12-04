// Hour labels follow packages/hedera/src/time.ts: the START of the hour in UTC, "2026-12-04T12Z".
// Lagos is UTC+1 all year, so Lagos hour L on date D is UTC hour L-1.

const LABEL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})Z$/;
const HOUR_MS = 3_600_000;
const LAGOS_MS = HOUR_MS;

export function hourLabel(d: Date): string {
  return `${d.toISOString().slice(0, 13)}Z`;
}

export function parseHour(label: string): Date {
  const m = LABEL.exec(label);
  if (!m) throw new Error(`bad hour label "${label}"`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]));
}

/** UTC label for Lagos hour `lagos` (0-23) on Lagos date `date` (YYYY-MM-DD). */
export function labelFor(date: string, lagos: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  return hourLabel(new Date(Date.UTC(y, mo - 1, d, lagos) - LAGOS_MS));
}

/** Lagos date and hour for a UTC label. */
export function lagosOf(label: string): { date: string; hour: number } {
  const t = new Date(parseHour(label).getTime() + LAGOS_MS);
  return { date: t.toISOString().slice(0, 10), hour: t.getUTCHours() };
}

export function lagosDate(d: Date): string {
  return new Date(d.getTime() + LAGOS_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d + n)).toISOString().slice(0, 10);
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function dayShort(date: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const w = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return `${DAYS[w]} ${d}`;
}

export function dayLong(date: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const w = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return `${DAYS[w]} ${d} ${MONTHS[mo - 1]}`;
}

export const hh = (h: number) => String(h).padStart(2, "0");
export const hourRange = (h: number) => `${hh(h)}:00 to ${hh((h + 1) % 24)}:00`;

/** "20:00" style Lagos time for an ISO timestamp. */
export function lagosClock(iso: string): string {
  const t = new Date(new Date(iso).getTime() + LAGOS_MS);
  return `${hh(t.getUTCHours())}:${hh(t.getUTCMinutes())}`;
}
