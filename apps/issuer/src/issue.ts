// Issuer decision for one /issue call. The body carries POINTERS only (plant, hour, meterSeq);
// the reading itself is read from the plant's meter topic, where only the seller key can post.
import { hourEnd, isComplete, parseHour, physics, plantSpec, type Reading } from "@cleanhour/hedera";
import { checkReading, type HourWeather } from "@cleanhour/energy";
import { crossCheck } from "@cleanhour/paid";

export interface IssueItem {
  hour: string;
  meterSeq: number;
}
export interface IssueRequest {
  plant: string;
  items: IssueItem[];
}
export type ItemResult =
  | { hour: string; meterSeq: number; status: "issued"; serials: number[]; tx?: string }
  | { hour: string; meterSeq: number; status: "duplicate"; serials: number[] }
  | { hour: string; meterSeq: number; status: "rejected"; reason: string; detail?: Record<string, unknown> };

export const MAX_ITEMS = 6;

/** Validate the request body. Returns an error string for anything off. */
export function parseIssueRequest(body: unknown, now = new Date()): IssueRequest | string {
  const b = body as { plant?: unknown; items?: unknown };
  if (!b || typeof b !== "object") return "body must be JSON";
  if (typeof b.plant !== "string" || !plantSpec(b.plant)) return "unknown plant";
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > MAX_ITEMS) return `items must be 1..${MAX_ITEMS}`;
  const items: IssueItem[] = [];
  for (const raw of b.items) {
    const it = raw as { hour?: unknown; meterSeq?: unknown };
    if (typeof it?.hour !== "string") return "item.hour missing";
    try {
      parseHour(it.hour);
    } catch {
      return `bad hour ${String(it.hour).slice(0, 20)}`;
    }
    if (!isComplete(it.hour, now)) return `hour ${it.hour} not complete`;
    if (typeof it.meterSeq !== "number" || !Number.isSafeInteger(it.meterSeq) || it.meterSeq < 1) return "item.meterSeq must be a positive integer";
    items.push({ hour: it.hour, meterSeq: it.meterSeq });
  }
  if (new Set(items.map((i) => i.hour)).size !== items.length) return "duplicate hour in request";
  if (new Set(items.map((i) => i.meterSeq)).size !== items.length) return "duplicate meterSeq in request";
  return { plant: b.plant, items };
}

export interface IssueDeps {
  getReading(plant: string, seq: number): Promise<{ reading: Reading; consensusAt: Date } | null>;
  /** Certificates already minted for this plant-hour (any chunk); delivered = every chunk delivered. */
  existing(plant: string, hour: string): Promise<{ serials: number[]; delivered: boolean; seq?: number } | null>;
  seqUsed(plant: string, hour: string, seq: number): Promise<boolean>;
  weather(plant: string, hour: string): Promise<HourWeather>;
  mint(plant: string, hour: string, kWh: string, seq: number): Promise<{ serials: number[]; duplicate: boolean; tx?: string }>;
  /** Independent hourly weather bought from WeatherXM (x402 on Base) for the cross-check; absent in tests/replays. */
  observed?(plant: string, hour: string): Promise<{ obs: { uvMax: number; windMaxKmh: number } } | { unavailable: string }>;
}

export async function decideItem(plant: string, item: IssueItem, d: IssueDeps): Promise<ItemResult> {
  const base = { hour: item.hour, meterSeq: item.meterSeq };
  const reject = (reason: string, detail?: Record<string, unknown>): ItemResult => ({ ...base, status: "rejected", reason, detail });

  const prior = await d.existing(plant, item.hour);
  if (prior) {
    // A different reading for an hour that already has certificates is refused (no double issue).
    if (prior.seq !== item.meterSeq) return reject(`hour already certified from meter seq ${prior.seq} (serials ${prior.serials.join(",")})`);
    // Same reading again: idempotent retry (fully delivered), or finish a crashed partial mint below.
    if (prior.delivered) return { ...base, status: "duplicate", serials: prior.serials };
  }
  if (await d.seqUsed(plant, item.hour, item.meterSeq)) return reject("meter seq already used for another hour");

  const got = await d.getReading(plant, item.meterSeq);
  if (!got) return reject("reading not found or malformed on the meter topic");
  const r = got.reading;
  if (r.plant !== plant || r.hour !== item.hour) return reject("reading names another plant or hour");
  if (got.consensusAt.getTime() < hourEnd(item.hour).getTime()) return reject("reading was posted before its hour ended");
  const kWh = Number(r.kWh);
  if (!(kWh > 0)) return reject("zero energy");

  const spec = plantSpec(plant)!;
  const w = await d.weather(plant, item.hour);
  const check = checkReading({ tech: spec.tech, capacityKw: spec.capacityKw, kWh, ghi: w.ghi, wind80: w.wind80 }, physics);
  const detail = { kWh: r.kWh, avgKw: check.avgKw, limitKw: Number(check.limitKw.toFixed(3)), ghi: w.ghi, wind80: Number(w.wind80.toFixed(2)) };
  if (!check.ok) return reject(check.reason, detail);

  // Second, independent source: what WeatherXM's stations observed. Only clear contradictions are refused; when it
  // is unavailable the physics check above still stands.
  if (d.observed && (spec.tech === "solar" || spec.tech === "wind")) {
    const o = await d.observed(plant, item.hour);
    if ("obs" in o) {
      const x = crossCheck({ tech: spec.tech, capacityKw: spec.capacityKw, kWh }, o.obs);
      if (!x.ok) return reject(x.reason, { ...detail, weatherxm: o.obs });
    }
  }

  const m = await d.mint(plant, item.hour, r.kWh, item.meterSeq);
  return m.duplicate ? { ...base, status: "duplicate", serials: m.serials } : { ...base, status: "issued", serials: m.serials, tx: m.tx };
}
