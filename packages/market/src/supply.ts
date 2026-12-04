// The issuer's supply feed: checked, unsold certificates by hour, each with its live offer. Pure.
import { addHours, parseHour, parseMetadata } from "@cleanhour/hedera";
import { offerRev, type Offer } from "./messages.ts";

export interface NftRow {
  serial: number;
  owner: string | null;
  deleted: boolean;
  metadata: string;
}
export interface SupplyItem {
  plant: string;
  serial: number;
  kWh: string;
  meterSeq: number;
  offerId: string;
  priceUSD: string;
  usdPerMWh: string;
  rule: string;
  expiry: string;
}
export interface SupplyHour {
  hour: string;
  items: SupplyItem[];
}

/** Latest offer per serial (highest revision); expired offers dropped. */
export function liveOffers(offers: Offer[], now: Date): Map<number, Offer> {
  const out = new Map<number, Offer>();
  for (const o of offers) {
    if (Date.parse(o.expiry) <= now.getTime()) continue;
    const cur = out.get(o.serial);
    if (!cur || offerRev(o.offerId) > offerRev(cur.offerId)) out.set(o.serial, o);
  }
  return out;
}

/**
 * Certificates in [from, to] (hour labels), in `zone`, still held by `seller`, not burned, and with a live
 * offer that matches the certificate's own metadata (plant, hour, kWh). Hours after `now` never appear.
 */
export function supplyView(p: {
  nfts: NftRow[];
  offers: Offer[];
  /** Who may sell each plant's certificates (generation plants → the seller, storage → the battery). */
  sellerOf: (plant: string) => string | undefined;
  zone: string;
  plantZone: (plant: string) => string | undefined;
  from: string;
  to: string;
  now: Date;
}): SupplyHour[] {
  // Per serial, the latest LIVE offer among those that match the certificate's own data. (Taking the latest
  // offer first and then checking it would let a bogus offer for a real serial hide the real one.)
  const bySerial = new Map<number, Offer[]>();
  for (const o of p.offers) if (Date.parse(o.expiry) > p.now.getTime()) bySerial.set(o.serial, [...(bySerial.get(o.serial) ?? []), o]);
  const lo = parseHour(p.from).getTime();
  const hi = parseHour(p.to).getTime();
  const byHour = new Map<string, SupplyItem[]>();
  for (const n of p.nfts) {
    if (n.deleted) continue;
    const md = parseMetadata(n.metadata);
    if (!md || p.plantZone(md.plant) !== p.zone || !n.owner || n.owner !== p.sellerOf(md.plant)) continue;
    const t = parseHour(md.hour).getTime();
    if (t < lo || t > hi || parseHour(addHours(md.hour, 1)).getTime() > p.now.getTime()) continue;
    const o = (bySerial.get(n.serial) ?? [])
      .filter((x) => x.plant === md.plant && x.hour === md.hour && x.kWh === md.kWh) // offer must match the certificate
      .sort((a, b) => offerRev(b.offerId) - offerRev(a.offerId))[0];
    if (!o) continue;
    const items = byHour.get(md.hour) ?? [];
    items.push({ plant: md.plant, serial: n.serial, kWh: md.kWh, meterSeq: md.seq, offerId: o.offerId, priceUSD: o.priceUSD, usdPerMWh: o.usdPerMWh, rule: o.rule, expiry: o.expiry });
    byHour.set(md.hour, items);
  }
  return [...byHour.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([hour, items]) => ({ hour, items: items.sort((a, b) => a.serial - b.serial) }));
}

/** Validate a /supply query. Returns an error string, or the window. */
export function parseSupplyQuery(q: Record<string, unknown>, zone: string, maxHours: number, now: Date): string | { from: string; to: string } {
  if (q.zone !== zone) return `unknown zone (this issuer serves ${zone})`;
  const { from, to } = q;
  if (typeof from !== "string" || typeof to !== "string") return "from and to are required (YYYY-MM-DDTHHZ)";
  let f: number, t: number;
  try {
    f = parseHour(from).getTime();
    t = parseHour(to).getTime();
  } catch {
    return "bad hour (want YYYY-MM-DDTHHZ)";
  }
  if (f > t) return "from is after to";
  if ((t - f) / 3_600_000 + 1 > maxHours) return `window over ${maxHours} hours`;
  if (parseHour(addHours(to, 1)).getTime() > now.getTime()) return "to is not a complete hour yet";
  return { from, to };
}
