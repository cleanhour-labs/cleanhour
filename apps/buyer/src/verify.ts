// The buyer checks every offer ITSELF (on top of the issuer): ENS identity, the certificate on-chain, the reading
// on the meter topic named in ENS, physics with its own weather, and ownership. Offer text (incl. any note) is data.
import path from "node:path";
import { ROOT, collection, getReadingAt, hourEnd, mirror, parseMetadata, physics, type Reading } from "@cleanhour/hedera";
import { checkReading, weather } from "@cleanhour/energy";
import type { AgentRecord } from "@cleanhour/ens";
import type { Offer } from "@cleanhour/market";

export interface VerifyDeps {
  agent(plant: string): Promise<AgentRecord | null>; // ENS, cached per run
  nft(serial: number): Promise<{ owner: string | null; deleted: boolean; metadata: string } | null>;
  reading(topic: string, seq: number): Promise<{ reading: Reading; consensusAt: Date } | null>;
  weather(lat: number, lon: number, hour: string): Promise<{ ghi: number; wind80: number }>;
}

export type Verdict = { ok: true; meterSeq: number } | { ok: false; reasons: string[] };

/**
 * `seller` = the account that paid for the offer message (the market topic's sender check), `zone` = the buyer's grid zone.
 * Collects every failed check so the audit shows all reasons (e.g. both "wrong plant" and "solar at night").
 */
export async function verifyOffer(o: Offer, seller: string, zone: string, d: VerifyDeps): Promise<Verdict> {
  const reasons: string[] = [];
  const ens = await d.agent(o.plant);
  if (!ens || !ens.resolver) return { ok: false, reasons: [`${o.plant} has no ENS name`] };
  if (ens.text["grid-zone"] !== zone) reasons.push(`ENS grid-zone ${ens.text["grid-zone"] ?? "missing"} is not ${zone}`);
  if (ens.hederaAccount?.id !== seller) reasons.push(`ENS hedera-account ${ens.hederaAccount?.id ?? "missing"} is not the selling account ${seller}`);
  if (!ens.linked?.consentValid) reasons.push("ENS account consent missing or invalid");

  const n = await d.nft(o.serial);
  const md = n ? parseMetadata(n.metadata) : null;
  if (!n || !md) return { ok: false, reasons: [...reasons, `certificate ${o.serial} not found`] };
  if (n.deleted) reasons.push(`certificate ${o.serial} is burned`);
  else if (n.owner !== seller) reasons.push(`certificate ${o.serial} is held by ${n.owner}, not the seller`);
  if (md.plant !== o.plant || md.hour !== o.hour) reasons.push(`certificate #${o.serial} is ${md.plant} ${md.hour}, not ${o.plant} ${o.hour}`);
  if (md.kWh !== o.kWh) reasons.push(`certificate #${o.serial} is ${md.kWh} kWh, offer says ${o.kWh}`);

  // Physics on the OFFER's claim, with the buyer's own weather at the ENS location (catches night solar even
  // when the serial points elsewhere).
  const tech = ens.text.tech === "wind" ? "wind" : "solar";
  const cap = Number(ens.text["capacity-kw"]);
  const lat = Number(ens.text.lat);
  const lon = Number(ens.text.lon);
  if (!(cap > 0) || !Number.isFinite(lat) || !Number.isFinite(lon)) reasons.push("ENS plant records incomplete");
  else {
    const topic = ens.text["meter-topic"] ?? "";
    const r = md.plant === o.plant && md.hour === o.hour ? await d.reading(topic, md.seq) : null;
    const claimKwh = r ? Number(r.reading.kWh) : Number(o.kWh);
    if (md.plant === o.plant && md.hour === o.hour) {
      if (!r) reasons.push(`no reading at ${topic} seq ${md.seq}`);
      else {
        if (r.reading.plant !== o.plant || r.reading.hour !== o.hour) reasons.push("meter reading names another plant or hour");
        if (r.consensusAt.getTime() < hourEnd(o.hour).getTime()) reasons.push("meter reading posted before its hour ended");
        if (Number(o.kWh) > Number(r.reading.kWh) + 1e-9) reasons.push(`certificate kWh ${o.kWh} above the reading ${r.reading.kWh}`);
      }
    }
    const w = await d.weather(lat, lon, o.hour);
    const c = checkReading({ tech, capacityKw: cap, kWh: claimKwh, ghi: w.ghi, wind80: w.wind80 }, physics);
    if (!c.ok) reasons.push(tech === "solar" && w.ghi <= 0 ? `solar at night: GHI ${w.ghi} W/m2` : c.reason!);
  }
  return reasons.length ? { ok: false, reasons } : { ok: true, meterSeq: md.seq };
}

const cacheDir = path.join(ROOT, "state", "weather");
/** Live dependencies (mirror, meter topic, Open-Meteo). ENS is passed in (cached by the caller). */
export const liveDeps = (agent: VerifyDeps["agent"]): VerifyDeps => ({
  agent,
  nft: (serial) => mirror.nft(collection(), serial),
  reading: (topic, seq) => getReadingAt(topic, seq),
  weather: async (lat, lon, hour) => (await weather(lat, lon, [hour], { cacheDir })).get(hour)!,
});
