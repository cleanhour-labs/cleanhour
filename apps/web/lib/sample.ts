// Sample data: one week ending Thu 3 Dec 2026, 20:00 Lagos, built by the same rules the agents use
// (seller pricing, issuer physics, the buyer's cheapest-offer rule, one daily budget). The numbers
// are deterministic, invented by this file, and always shown as "Sample data". Sample ids never link
// to HashScan.
import { PLANTS, RULES } from "./config.ts";
import { addDays, labelFor } from "./time.ts";
import type { AuditEntry, Book, Certificate, DataSet, Day, Decision, Hour, OfferView, Reading, Rejection } from "./types.ts";

export const SAMPLE_TODAY = "2026-12-03";
export const SAMPLE_NOW_LAGOS = 20; // Thu 3 Dec, 20:00 Lagos
const SUNRISE = 6 + 41 / 60;
const SUNSET = 18 + 39 / 60;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seedOf = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
const round3 = (x: number) => Math.round(x * 1000) / 1000;
const ceil6 = (x: number) => Math.ceil(x * 1e6 - 1e-9) / 1e6;

/** Share of clear-sky sunlight in the Lagos hour starting at h. */
function sun(h: number): number {
  const mid = h + 0.5;
  if (mid <= SUNRISE || mid >= SUNSET) return 0;
  return Math.sin((Math.PI * (mid - SUNRISE)) / (SUNSET - SUNRISE));
}

function windPower(v: number, cap: number): number {
  if (v < 3 || v >= 25) return 0;
  if (v >= 10) return cap;
  return cap * ((v - 3) / 7) ** 3;
}

export function buildSample(): DataSet {
  const days: Day[] = [];
  const audit: AuditEntry[] = [];
  const certificates: Certificate[] = [];
  const seq = { buyer: 1240, issuer: 3100, seller: 2050 };
  const meterSeq: Record<string, number> = { "roof-lagos": 1380, "solar-sim": 1390, "wind-sim": 1385 };
  let serial = 180;
  let txn = 0;
  let sched = 0;
  const tx = () => `sample-tx-${String(++txn).padStart(4, "0")}`;
  const log = (topic: AuditEntry["topic"], agent: string, type: string, at: Date, data: Record<string, unknown>) =>
    audit.push({ topic, seq: ++seq[topic], at: at.toISOString(), agent, type, data });

  for (let d = 6; d >= 0; d--) {
    const date = addDays(SAMPLE_TODAY, -d);
    const isToday = d === 0;
    const r = rng(seedOf(date));
    const windBase = 3.5 + r() * 4.5;
    const rateNGN = Math.round(1340 + r() * 40);
    const capUSD = Math.floor((RULES.dailyBudgetNGN / rateNGN) * 1e6) / 1e6;
    const book: Book = { budgetNGN: RULES.dailyBudgetNGN, rateNGN, capUSD, purchasesUSD: 0, supplyFeesUSD: 0, baseCallsUSD: 0.005, remainingUSD: 0 };
    const best: Record<string, number> = {};
    const hours: Hour[] = [];
    const dayStart = new Date(`${date}T00:10:00+01:00`);
    log("buyer", "buyer", "rate", dayStart, { day: date, usdcNgn: rateNGN, source: "coingecko", costUSD: "0.005000" });
    log("buyer", "buyer", "budget.resize", dayStart, { day: date, budgetNGN: RULES.dailyBudgetNGN, usdcNgn: rateNGN, capUSD: capUSD.toFixed(6) });

    for (let h = 0; h < 24; h++) {
      const id = labelFor(date, h);
      const complete = !isToday || h < SAMPLE_NOW_LAGOS;
      const isNow = isToday && h === SAMPLE_NOW_LAGOS;
      const decidedAt = new Date(new Date(`${date}T${String(h).padStart(2, "0")}:00:00+01:00`).getTime() + 70 * 60_000);
      const cloud = 0.55 + r() * 0.45;
      const gust = (r() - 0.5) * 2;
      // The last day gets a steady night, a calm afternoon and a strong evening, so the demo shows a
      // spot buy, a dirty hour and a large buy waiting for signature on the same day.
      const wind = isToday
        ? (h < 7 ? 6.2 : h >= 17 ? 9 : 2.5) + gust * 0.3
        : Math.max(0, windBase + 2.2 * Math.sin((h / 24) * 2 * Math.PI + 1) + gust);
      const readings: Reading[] = [];
      const offers: OfferView[] = [];
      const rejections: Rejection[] = [];
      if (!complete) {
        hours.push({ id, date, lagos: h, state: "future", isNow, readings, offers, rejections, refused: [], decision: { kind: "none" } });
        continue;
      }

      const kwh: Record<string, number> = {
        "roof-lagos": round3(6 * 0.8 * sun(h) * cloud),
        "solar-sim": round3(2000 * 0.8 * sun(h) * cloud),
        "wind-sim": round3(windPower(wind, 1500) * 0.8),
      };
      // The dishonest seller run: solar-sim claims output at 02:00 on the last day.
      if (isToday && h === 2) kwh["solar-sim"] = 400;

      for (const p of PLANTS) {
        const k = kwh[p.name];
        if (k < 0.05) continue; // the seller treats an hour under 50 W as zero
        const ms = ++meterSeq[p.name];
        readings.push({ plant: p.name, kWh: k, meterSeq: ms, source: p.simulated ? "sim" : "deye" });
        const night = p.tech === "solar" && sun(h) === 0;
        if (night) {
          const reason = `solar output ${k.toFixed(3)} kW above physical limit 0.050 kW (GHI 0 W/m2)`;
          rejections.push({ plant: p.name, kWh: k, meterSeq: ms, reason });
          log("issuer", "issuer", "reject", decidedAt, { plant: p.name, hour: id, meterSeq: ms, reason });
          continue;
        }
        const s = ++serial;
        const mintTx = tx();
        log("issuer", "issuer", "mint", decidedAt, { plant: p.name, hour: id, kWh: k.toFixed(3), seq: ms, serial: s, tx: mintTx });
        const scarce = best[p.name] !== undefined && k < best[p.name] * 0.5;
        best[p.name] = Math.max(best[p.name] ?? 0, k);
        const usdPerMWh = RULES.usdPerMWh * (scarce ? RULES.scarceMultiplier : 1);
        const priceUSD = ceil6((k * usdPerMWh) / 1000);
        const offerId = `${p.name}:${id}:${s}:r1`;
        offers.push({ offerId, plant: p.name, serial: s, kWh: k, priceUSD, rule: scarce ? "scarce" : "normal" });
        certificates.push({ serial: s, plant: p.name, hour: id, kWh: k, meterSeq: ms, readAt: decidedAt.toISOString(), mintTx, offer: { offerId, priceUSD, rule: scarce ? "scarce" : "normal" } });
      }

      // Buyer: one paid supply call, then the cheapest offer for the hour that just ended.
      book.supplyFeesUSD = round6(book.supplyFeesUSD + RULES.supplyFeeUSD);
      const left = round6(book.capUSD - book.purchasesUSD - book.supplyFeesUSD - book.baseCallsUSD);
      const sorted = [...offers].sort((a, b) => a.priceUSD - b.priceUSD || a.serial - b.serial);
      let decision: Decision;
      if (!sorted.length) {
        decision = { kind: "dirty", why: `no clean certificate offered for ${id}: dirty hour` };
      } else {
        const o = sorted[0];
        if (o.priceUSD > left) {
          decision = { kind: "dirty", why: `cheapest offer ${o.priceUSD.toFixed(6)} USD > remaining budget: dirty hour`, refusedPriceUSD: o.priceUSD, overBudget: true };
          log("buyer", "buyer", "reject", decidedAt, { offerId: o.offerId, serial: o.serial, price: o.priceUSD.toFixed(6), remaining: left.toFixed(6), reason: "over budget" });
        } else if (o.priceUSD <= RULES.approvalThresholdUSD) {
          const t = tx();
          decision = { kind: "buy", serial: o.serial, serials: [o.serial], plant: o.plant, kWh: o.kWh, priceUSD: o.priceUSD, tx: t, why: `cheapest of ${sorted.length} offers for ${id}` };
          book.purchasesUSD = round6(book.purchasesUSD + o.priceUSD);
          log("buyer", "buyer", "buy", decidedAt, { serial: o.serial, price: o.priceUSD.toFixed(6), offerId: o.offerId, tx: t });
          sell(o, t);
        } else {
          const scheduleId = `sample-schedule-${++sched}`;
          const why = `cheapest offer ${o.priceUSD.toFixed(6)} USD is above the per-purchase cap: needs the human's signature`;
          book.purchasesUSD = round6(book.purchasesUSD + o.priceUSD);
          log("buyer", "buyer", "schedule.waiting", decidedAt, { scheduleId, serial: o.serial, price: o.priceUSD.toFixed(6), offerId: o.offerId });
          if (isToday) {
            decision = { kind: "waiting", scheduleId, serial: o.serial, serials: [o.serial], plant: o.plant, kWh: o.kWh, priceUSD: o.priceUSD, why };
          } else {
            const t = tx();
            const approvedAt = new Date(decidedAt.getTime() + 25 * 60_000);
            log("buyer", "buyer", "schedule.approved", approvedAt, { scheduleId, tx: t, by: "human" });
            decision = { kind: "buy", serial: o.serial, serials: [o.serial], plant: o.plant, kWh: o.kWh, priceUSD: o.priceUSD, tx: t, why, approved: true };
            sell(o, t, scheduleId);
          }
        }
      }
      const state = decision.kind === "buy" ? (decision.plant === "roof-lagos" ? "real" : "bought") : decision.kind === "waiting" ? "waiting" : "dirty";
      hours.push({ id, date, lagos: h, state, isNow, readings, offers, rejections, refused: [], decision });

      function sell(o: OfferView, t: string, viaSchedule?: string) {
        const c = certificates.find((x) => x.serial === o.serial);
        if (c) c.sale = { tx: t, priceUSD: o.priceUSD, viaSchedule };
        log("seller", "seller", "sold", decidedAt, { offerId: o.offerId, serial: o.serial, price: o.priceUSD.toFixed(6) });
      }
    }
    book.remainingUSD = round6(book.capUSD - book.purchasesUSD - book.supplyFeesUSD - book.baseCallsUSD);
    days.push({ date, hours, book, shifts: [] });
  }

  return {
    source: "sample",
    asOf: new Date(`${SAMPLE_TODAY}T${SAMPLE_NOW_LAGOS}:00:00+01:00`).toISOString(),
    nowHour: labelFor(SAMPLE_TODAY, SAMPLE_NOW_LAGOS),
    days,
    audit: audit.sort((a, b) => a.at.localeCompare(b.at)),
    certificates,
    ids: null,
  };
}

function round6(x: number) {
  return Math.round(x * 1e6) / 1e6;
}
