// Battery agent (battery-sim): shifts clean energy in time HONESTLY. Midday it buys certificates and has the issuer
// retire them into its state of charge (pull + burn + credit, the issuer's ledger); from 18:00 Lagos it asks the
// issuer to mint storage-discharge certificates and sells them at the storage premium. It never resells a
// midday certificate for the evening.
import fs from "node:fs";
import path from "node:path";
import {
  BudgetError,
  LAGOS_ZONE,
  OfferMismatch,
  ROOT,
  acceptSale,
  audit,
  auditTopic,
  cfg,
  chunkKwh,
  collection,
  formatKwh,
  fromUnits,
  issuerUrl,
  kit,
  kwhToWh,
  lagosRange,
  loadState,
  market,
  mirror,
  party,
  payingFetch,
  toUnits,
} from "@cleanhour/hedera";
import { dayAheadWeather } from "@cleanhour/energy";
import { bundleId, MarketReader, offerId, postMarket, type Offer, type SupplyHour } from "@cleanhour/market";
import { loadMarketBook, saveMarketBook } from "../../seller/src/market.ts";

export const PLANT = "battery-sim";
const spec = () => cfg.storage[PLANT];
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The battery's pricing rule: base × premium. Break-even = base ÷ efficiency (it loses 12 % in storage). Pure. */
export function storagePrice(kWh: string, baseUsdPerMWh: string, premium: number, efficiency: number) {
  // Exact integer math (no float drift): rate in units per MWh, energy in Wh, round up to a whole unit.
  const rateUnits = (toUnits(baseUsdPerMWh) * BigInt(Math.round(premium * 100))) / 100n;
  const units = (kwhToWh(kWh) * rateUnits + 999_999n) / 1_000_000n;
  const breakEven = 1 / efficiency;
  return { usdPerMWh: fromUnits(rateUnits), units, priceUSD: fromUnits(units), breakEvenMultiple: Number(breakEven.toFixed(2)), marginMultiple: Number((premium - breakEven).toFixed(2)) };
}

/** Charge hours: the two sunniest forecast hours between 09:00 and 16:00 Lagos (index 9..15). Pure. */
export function chargeHours(dayHours: string[], ghi: Map<string, number>): string[] {
  return dayHours
    .slice(9, 16)
    .map((h) => ({ h, g: ghi.get(h) ?? 0 }))
    .sort((a, b) => b.g - a.g || a.h.localeCompare(b.h))
    .slice(0, 2)
    .map((x) => x.h)
    .sort();
}

interface BatteryDay {
  chargeHours: string[];
  charged: Record<string, number[]>; // hour → serials charged
  discharged: Record<string, { kWh: string; serials: number[] }>;
}
interface BatteryBook {
  days: Record<string, BatteryDay>;
}
const file = path.join(ROOT, "state", `${cfg.network}-battery.json`);
const loadBook = (): BatteryBook => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { days: {} });
function saveBook(b: BatteryBook) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(b, null, 2)}\n`);
}

export class Battery {
  readonly me = party("battery");
  readonly topic = auditTopic("battery");
  readonly seller = loadState().accounts.seller!;
  private pay = payingFetch(this.me, toUnits(cfg.issuanceFeeUSD) > toUnits(cfg.supplyFeeUSD) ? toUnits(cfg.issuanceFeeUSD) : toUnits(cfg.supplyFeeUSD));
  constructor(
    readonly reader: MarketReader,
    readonly log = (s: string) => console.log(s),
  ) {}

  private audit(type: string, id: string, data: Record<string, unknown>) {
    return audit(this.topic, this.me, "battery", type, id, data);
  }

  async startDay(day: string, dayHours: string[]) {
    const b = loadBook();
    if (b.days[day]) return;
    const solar = cfg.plants["solar-sim"];
    const wx = await dayAheadWeather(solar.lat, solar.lon, dayHours, { cacheDir: path.join(ROOT, "state", "weather") });
    const hours = chargeHours(dayHours, new Map(dayHours.map((h) => [h, wx.get(h)!.ghi])));
    b.days[day] = { chargeHours: hours, charged: {}, discharged: {} };
    saveBook(b);
    const s = spec();
    await this.audit("plan", `battery-plan:${day}`, { day, chargeHours: hours.map((h) => lagosRange(h)), dischargeFrom: "18:00 Lagos", capacityKwh: s.capacityKwh, maxKw: s.maxKw, efficiency: s.efficiency });
    this.log(`  battery plans to charge in ${hours.map((h) => lagosRange(h)).join(", ")} Lagos and discharge from 18:00 (${s.capacityKwh} kWh, ${s.maxKw} kW, ${s.efficiency} round trip)`);
  }

  private async state(): Promise<{ soc: number; capacity: number }> {
    return (await fetch(`${issuerUrl}/storage/state?plant=${PLANT}`, { signal: AbortSignal.timeout(10_000) })).json() as Promise<{ soc: number; capacity: number }>;
  }

  private async paid<T>(pathname: string, body: unknown): Promise<T> {
    const res = await this.pay(`${issuerUrl}${pathname}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`issuer ${pathname} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<T>;
  }

  /** Before the buyer's step for `hour`: discharge from 18:00 Lagos so storage is on offer for that hour. */
  async dischargeStep(day: string, dayHours: string[], hour: string) {
    const d = loadBook().days[day];
    if (d && dayHours.indexOf(hour) >= 18 && !d.discharged[hour]) await this.discharge(day, hour);
  }

  /** After the buyer's step (the buyer gets first pick): charge in the planned midday hours. */
  async chargeStep(day: string, hour: string) {
    const d = loadBook().days[day];
    if (d && d.chargeHours.includes(hour) && !d.charged[hour]) await this.charge(day, hour);
  }

  private async charge(day: string, hour: string) {
    const s = spec();
    const st = await this.state();
    const room = r3((st.capacity - st.soc) / s.efficiency); // kWh of certificates that still fit
    const want = Math.min(s.maxKw, room);
    if (want < 1) return this.log(`    battery full (SoC ${st.soc} kWh): no charge in ${hour}`);
    // Issuer-attested supply for this hour, generation only, cheapest first, never scarce-priced.
    const res = await this.pay(`${issuerUrl}/supply?zone=${LAGOS_ZONE}&from=${hour}&to=${hour}`, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return this.log(`    battery: supply ${res.status}, no charge in ${hour}`);
    const items = ((await res.json()) as { hours: SupplyHour[] }).hours.flatMap((h) => h.items).filter((x) => !cfg.storage[x.plant] && x.rule === "normal");
    items.sort((a, b) => Number(toUnits(a.priceUSD) * 1000n / BigInt(Math.max(1, Math.round(Number(a.kWh) * 1000)))) - Number(toUnits(b.priceUSD) * 1000n / BigInt(Math.max(1, Math.round(Number(b.kWh) * 1000)))) || b.serial - a.serial);
    const picks: typeof items = [];
    let kWh = 0;
    for (const it of items) {
      if (picks.length >= 10 || kWh + Number(it.kWh) > want + 1e-9) continue;
      picks.push(it);
      kWh += Number(it.kWh);
    }
    if (!picks.length) return this.log(`    battery: nothing to charge from in ${hour}`);
    const units = picks.reduce((a, p) => a + toUnits(p.priceUSD), 0n);
    const offerIds = picks.map((p) => p.offerId);
    const ref = bundleId(offerIds);
    const terms = { serials: picks.map((p) => p.serial), seller: this.seller, buyer: this.me.id.toString(), payer: this.me.id.toString(), priceUnits: units, ref };
    const { seq } = await postMarket(this.me, { v: 1, type: "accept", bundle: ref, offerIds, mode: "spot", buyer: terms.buyer, payer: terms.payer });
    const reply = await this.reader.waitFor((r) => (r.seq > seq && r.from === "seller" && (r.msg.type === "sale" || r.msg.type === "decline") && r.msg.bundle === ref ? r.msg : undefined), 90);
    if (reply?.type !== "sale") return this.log(`    battery charge purchase failed: ${reply?.type === "decline" ? reply.reason : "no sale from the seller"}`);
    try {
      const tx = await acceptSale(Buffer.from(reply.bytes, "base64"), terms, { hour, purpose: "charge" }, this.me, this.topic);
      this.log(`    battery bought ${picks.length} cert(s), ${r3(kWh)} kWh for ${fromUnits(units)} USD to charge: ${tx}`);
    } catch (e) {
      if (!(e instanceof OfferMismatch || e instanceof BudgetError)) throw e;
      return this.log(`    battery refused the sale: ${e.message}`);
    }
    // Let the issuer take exactly these certificates (Agent Kit, audited), then charge: pull + burn + credit in one flow.
    await mirror.waitFor(() => Promise.all(terms.serials.map((sn) => mirror.nft(collection(), sn))), (ns) => ns.every((n) => n?.owner === this.me.id.toString()), 10);
    await kit(this.me, "approve_nft_allowance_tool", { ownerAccountId: this.me.id.toString(), spenderAccountId: loadState().accounts.issuer!, tokenId: collection(), serialNumbers: terms.serials, transactionMemo: `charge ${hour}` }, this.topic);
    const r = await this.paid<{ refused?: boolean; reason?: string; stored?: number; soc?: number; burnTx?: string }>("/storage/charge", { plant: PLANT, serials: terms.serials });
    if (r.refused) return this.log(`    charge refused by the issuer: ${r.reason}`);
    const b = loadBook();
    b.days[day].charged[hour] = terms.serials;
    saveBook(b);
    await this.audit("charge", `charge:${hour}`, { hour, serials: terms.serials, kWh: formatKwh(kWh), stored: r.stored, socAfter: r.soc, burnTx: r.burnTx });
    this.log(`    CHARGED ${r3(kWh)} kWh from ${hour} → stored ${r.stored} kWh (issuer SoC ${r.soc})`);
  }

  private async discharge(day: string, hour: string) {
    const s = spec();
    const st = await this.state();
    const kWh = r3(Math.min(s.maxKw, st.soc));
    if (kWh < 0.05) return;
    const r = await this.paid<{ refused?: boolean; reason?: string; serials?: number[]; soc?: number }>("/storage/discharge", { plant: PLANT, hour, kWh: formatKwh(kWh) });
    if (r.refused || !r.serials) return this.log(`    discharge refused by the issuer: ${r.reason}`);
    const b = loadBook();
    b.days[day].discharged[hour] = { kWh: formatKwh(kWh), serials: r.serials };
    saveBook(b);
    this.log(`    DISCHARGED ${kWh} kWh in ${hour} → ${r.serials.length} storage cert(s), issuer SoC ${r.soc}`);
    await this.offer(hour, formatKwh(kWh), r.serials);
  }

  /** Offer storage certificates at base × premium; log break-even and margin with each. */
  private async offer(hour: string, kWh: string, serials: number[]) {
    const s = spec();
    const mb = loadMarketBook("battery");
    const chunks = chunkKwh(kWh);
    let lastSeq = 0;
    for (const [n, serial] of serials.entries()) {
      if (mb.offers[serial]) continue;
      const p = storagePrice(chunks[n], cfg.usdPerMWh, s.premium, s.efficiency);
      const offer: Offer = {
        v: 1,
        type: "offer",
        offerId: offerId(PLANT, hour, serial),
        plant: PLANT,
        zone: s.zone,
        hour,
        serial,
        kWh: chunks[n],
        usdPerMWh: p.usdPerMWh,
        priceUSD: p.priceUSD,
        expiry: new Date(Date.now() + market.offerTtlHours * 3_600_000).toISOString(),
        rule: "storage",
      };
      const { seq } = await postMarket(this.me, offer);
      lastSeq = seq;
      mb.offers[serial] = { offerId: offer.offerId, plant: PLANT, hour, kWh: offer.kWh, priceUnits: p.units.toString(), seq, expiry: offer.expiry };
      saveMarketBook(mb, "battery");
      await this.audit("storage.offer", `offer:${offer.offerId}`, { offerId: offer.offerId, kWh: offer.kWh, priceUSD: p.priceUSD, usdPerMWh: p.usdPerMWh, baseUsdPerMWh: cfg.usdPerMWh, premium: s.premium, breakEvenMultiple: p.breakEvenMultiple, marginMultiple: p.marginMultiple });
      this.log(`    storage offer ${offer.offerId}: ${offer.kWh} kWh at ${p.usdPerMWh} USD/MWh = base ×${s.premium} (break-even ×${p.breakEvenMultiple}, margin ×${p.marginMultiple})`);
    }
    // Readers (the issuer's supply feed, the buyer) see only the mirror: wait until the offers are there.
    if (lastSeq > 0) await mirror.waitFor(() => mirror.topicMessagesAfter(loadState().topics.market!, lastSeq - 1, 1), (m) => m.length > 0, 15);
  }
}
