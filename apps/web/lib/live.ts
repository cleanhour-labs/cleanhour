// Testnet data: turns what the agents wrote to Hedera (meter, market and audit topics) into the
// same shapes the sample uses. Pure: the caller fetches the messages, so this is tested on fixtures.
// Every message is DATA. It is parsed strictly, accepted only from the account allowed to send it
// (the mirror's payer, not a field in the message), and never followed as an instruction.
import { PLANTS, RULES, plantByName } from "./config.ts";
import { addDays, hourLabel, labelFor, lagosDate, lagosOf, parseHour } from "./time.ts";
import type { AuditEntry, Book, Certificate, DataSet, Day, Decision, Hour, Ids, OfferView, Reading, Rejection } from "./types.ts";

/** One mirror topic message as fetched. */
export interface RawMsg {
  seq: number;
  consensus: string; // "seconds.nanos"
  payer?: string;
  message: string; // base64
  chunk?: { id: string; number: number; total: number };
}

/** One whole message after chunks are joined. */
export interface Msg {
  seq: number;
  at: string; // ISO consensus time of the last chunk
  payer?: string;
  text: string;
}

export interface LiveInput {
  ids: Ids;
  now: Date;
  audit: Record<"buyer" | "issuer" | "seller", RawMsg[]>;
  meter: Record<string, RawMsg[]>; // by plant
  market: RawMsg[];
}

export const WINDOW_DAYS = 7;

const consensusIso = (c: string) => {
  const [s, n = "0"] = c.split(".");
  return new Date(Number(s) * 1000 + Math.floor(Number(n.padEnd(9, "0").slice(0, 9)) / 1e6)).toISOString();
};

/** Join chunked messages. Incomplete ones are left out. Keeps the first chunk's payer. */
export function assemble(raw: RawMsg[]): Msg[] {
  const groups = new Map<string, RawMsg[]>();
  for (const m of raw) {
    const key = m.chunk ? `c:${m.chunk.id}` : `s:${m.seq}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const out: Msg[] = [];
  for (const parts of groups.values()) {
    parts.sort((a, b) => (a.chunk?.number ?? 1) - (b.chunk?.number ?? 1));
    if (parts.length < (parts[0].chunk?.total ?? 1)) continue;
    const last = parts[parts.length - 1];
    out.push({ seq: last.seq, at: consensusIso(last.consensus), payer: parts[0].payer, text: Buffer.concat(parts.map((p) => Buffer.from(p.message, "base64"))).toString("utf8") });
  }
  return out.sort((a, b) => a.seq - b.seq);
}

// ---------- strict parsing ----------

const HOUR = /^\d{4}-\d{2}-\d{2}T\d{2}Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KWH = /^\d{1,7}\.\d{3}$/;
const USD = /^\d{1,6}(\.\d{1,6})?$/;
const OFFER_ID = /^([a-z0-9-]{1,32}):(\d{4}-\d{2}-\d{2}T\d{2}Z):(\d{1,9}):r(\d{1,3})$/;
const ID = /^0\.0\.\d{1,12}$/;
const TX = /^0\.0\.\d{1,12}@\d{1,12}\.\d{1,9}$/;

const isHour = (x: unknown): x is string => {
  if (typeof x !== "string" || !HOUR.test(x)) return false;
  try {
    parseHour(x);
    return true;
  } catch {
    return false;
  }
};
const text = (x: unknown, max = 300): string | undefined => (typeof x === "string" && x.length <= max ? x : undefined);
const usdNum = (x: unknown): number | undefined => (typeof x === "string" && USD.test(x) ? Number(x) : typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined);
const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x)) ? Number(x) : undefined);
const txId = (x: unknown): string | undefined => (typeof x === "string" && TX.test(x) ? x : undefined);
const id = (x: unknown): string | undefined => (typeof x === "string" && ID.test(x) ? x : undefined);

export function parseOfferId(s: unknown): { plant: string; hour: string; serial: number } | null {
  if (typeof s !== "string") return null;
  const m = OFFER_ID.exec(s);
  return m && plantByName(m[1]) ? { plant: m[1], hour: m[2], serial: Number(m[3]) } : null;
}

interface Event {
  topic: "buyer" | "issuer" | "seller";
  seq: number;
  at: string;
  agent: string;
  type: string;
  data: Record<string, unknown>;
}

function parseEvents(topic: Event["topic"], msgs: Msg[], allowed: Set<string>): Event[] {
  const seen = new Set<string>();
  const out: Event[] = [];
  for (const m of msgs) {
    if (!m.payer || !allowed.has(m.payer) || m.text.length > 20_000) continue;
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(m.text);
    } catch {
      continue;
    }
    if (!e || typeof e !== "object" || e.v !== 1) continue;
    const eid = text(e.id, 200);
    const type = text(e.type, 40);
    const agent = text(e.agent, 40);
    if (!eid || !type || !agent || !e.data || typeof e.data !== "object" || Array.isArray(e.data)) continue;
    if (seen.has(eid)) continue;
    seen.add(eid);
    out.push({ topic, seq: m.seq, at: m.at, agent, type, data: e.data as Record<string, unknown> });
  }
  return out;
}

interface MeterReading extends Reading {
  hour: string;
  at: string;
}

function parseReadings(plant: string, msgs: Msg[], seller: string): MeterReading[] {
  const out: MeterReading[] = [];
  for (const m of msgs) {
    if (m.payer !== seller || m.text.length > 1000) continue;
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(m.text);
    } catch {
      continue;
    }
    if (!r || r.v !== 1 || r.plant !== plant || !isHour(r.hour) || typeof r.kWh !== "string" || !/^\d+\.\d{3}$/.test(r.kWh)) continue;
    if (r.source !== "deye" && r.source !== "sim") continue;
    out.push({ plant, hour: r.hour as string, kWh: Number(r.kWh), meterSeq: m.seq, source: r.source as "deye" | "sim", at: m.at });
  }
  return out;
}

interface MarketOffer extends OfferView {
  hour: string;
  rev: number;
  seq: number;
}

function parseMarket(msgs: Msg[], ids: Ids) {
  const offers = new Map<number, MarketOffer>(); // latest revision per serial
  const declines = new Map<string, string>(); // offerId -> reason
  for (const m of msgs) {
    if (m.text.length > 4096) continue;
    let x: Record<string, unknown>;
    try {
      x = JSON.parse(m.text);
    } catch {
      continue;
    }
    if (!x || x.v !== 1) continue;
    const o = parseOfferId(x.offerId);
    if (!o) continue;
    if (x.type === "offer" && m.payer === ids.accounts.seller) {
      const kWh = typeof x.kWh === "string" && KWH.test(x.kWh) ? Number(x.kWh) : undefined;
      const price = usdNum(x.priceUSD);
      if (kWh === undefined || price === undefined || x.plant !== o.plant || x.hour !== o.hour || x.serial !== o.serial) continue;
      if (x.rule !== "scarce" && x.rule !== "normal") continue;
      const rev = Number(String(x.offerId).split(":r").at(-1));
      const prev = offers.get(o.serial);
      if (!prev || rev >= prev.rev) offers.set(o.serial, { offerId: x.offerId as string, plant: o.plant, serial: o.serial, kWh, priceUSD: price, rule: x.rule as "scarce" | "normal", hour: o.hour, rev, seq: m.seq });
    } else if (x.type === "decline" && m.payer === ids.accounts.seller) {
      const reason = text(x.reason, 200);
      if (reason) declines.set(x.offerId as string, reason);
    }
  }
  return { offers, declines };
}

// ---------- building the view ----------

export function buildLive(input: LiveInput): DataSet {
  const { ids, now } = input;
  const nowHour = hourLabel(now);
  const today = lagosDate(now);
  const acc = ids.accounts;

  const buyerEvents = parseEvents("buyer", assemble(input.audit.buyer), new Set([acc.buyer, acc.treasury]));
  const issuerEvents = parseEvents("issuer", assemble(input.audit.issuer), new Set([acc.issuer]));
  const sellerEvents = parseEvents("seller", assemble(input.audit.seller), new Set([acc.seller]));
  const readings: MeterReading[] = PLANTS.flatMap((p) => parseReadings(p.name, assemble(input.meter[p.name] ?? []), acc.seller));
  const { offers, declines } = parseMarket(assemble(input.market), ids);

  // Lookups.
  const readingBySeq = new Map(readings.map((r) => [`${r.plant}:${r.meterSeq}`, r]));
  const byType = (evs: Event[], type: string) => evs.filter((e) => e.type === type);
  const books = byType(buyerEvents, "book");
  const buyByOffer = new Map<string, Event>();
  const buyBySerial = new Map<number, Event>();
  for (const e of byType(buyerEvents, "buy")) {
    if (typeof e.data.offerId === "string") buyByOffer.set(e.data.offerId, e);
    if (typeof e.data.serial === "number") buyBySerial.set(e.data.serial, e);
  }
  const waitingByOffer = new Map<string, Event>();
  for (const e of byType(buyerEvents, "schedule.waiting")) if (typeof e.data.offerId === "string") waitingByOffer.set(e.data.offerId, e);
  const approved = new Map<string, Event>();
  for (const e of byType(buyerEvents, "schedule.approved")) if (id(e.data.scheduleId)) approved.set(e.data.scheduleId as string, e);
  const cancelled = new Set(byType(buyerEvents, "schedule.cancel").map((e) => id(e.data.scheduleId)).filter(Boolean) as string[]);
  const rejectByOffer = new Map<string, string>();
  for (const e of byType(buyerEvents, "reject")) {
    const reason = text(e.data.reason, 300);
    if (typeof e.data.offerId === "string" && reason) rejectByOffer.set(e.data.offerId, reason);
  }
  const mints = byType(issuerEvents, "mint");
  const burnBySerial = new Map<number, string>();
  for (const e of byType(issuerEvents, "burn")) if (typeof e.data.serial === "number" && txId(e.data.tx)) burnBySerial.set(e.data.serial, e.data.tx as string);

  // Window: up to a week, starting at the first day the agents wrote anything for.
  const activity = [
    ...books.map((e) => (typeof e.data.day === "string" && DAY.test(e.data.day) ? e.data.day : undefined)),
    ...readings.map((r) => lagosOf(r.hour).date),
  ].filter((d): d is string => !!d && d <= today);
  const earliest = addDays(today, -(WINDOW_DAYS - 1));
  const first = activity.length ? activity.reduce((a, b) => (a < b ? a : b)) : today;
  const start = first > earliest ? first : earliest;

  const kwhOf = (offerId: string) => {
    const o = parseOfferId(offerId);
    return (o && offers.get(o.serial)?.kWh) ?? (o ? num(mints.find((m) => m.data.serial === o.serial)?.data.kWh) : undefined) ?? 0;
  };

  function decide(hourId: string): Decision | null {
    const step = books.filter((e) => e.data.hour === hourId && ["spot", "large", "none", "supply-unavailable"].includes(String(e.data.action))).at(-1);
    if (!step) return null;
    const action = String(step.data.action);
    const why = text(step.data.why, 300) ?? "";
    if (action === "none") return { kind: "dirty", why: why || `no clean certificate bought for ${hourId}: dirty hour` };
    if (action === "supply-unavailable") return { kind: "dirty", why: "the supply feed did not answer after 3 tries: dirty hour" };
    const offerId = typeof step.data.offerId === "string" ? step.data.offerId : "";
    const o = parseOfferId(offerId);
    if (!o) return { kind: "dirty", why: why || "the buy step named no valid offer" };
    const priceUSD = usdNum(step.data.priceUSD) ?? 0;
    const kWh = kwhOf(offerId);
    const failed = (fallback: string): Decision => ({
      kind: "dirty",
      why: `${rejectByOffer.get(offerId) ?? (declines.has(offerId) ? `the seller declined: ${declines.get(offerId)}` : fallback)}: dirty hour`,
      refusedPriceUSD: priceUSD,
    });
    if (action === "spot") {
      const b = buyByOffer.get(offerId);
      const tx = b && txId(b.data.tx);
      if (b && tx) return { kind: "buy", serial: o.serial, plant: o.plant, kWh, priceUSD: usdNum(b.data.price) ?? priceUSD, tx, why };
      return failed("the spot buy did not complete");
    }
    const w = waitingByOffer.get(offerId);
    const scheduleId = w && id(w.data.scheduleId);
    if (!scheduleId) return failed("the seller did not co-sign the large buy in time");
    if (cancelled.has(scheduleId)) return { kind: "dirty", why: `large buy cancelled (schedule ${scheduleId}): dirty hour`, refusedPriceUSD: priceUSD };
    const a = approved.get(scheduleId);
    const atx = a && txId(a.data.tx);
    if (atx) return { kind: "buy", serial: o.serial, plant: o.plant, kWh, priceUSD, tx: atx, why, approved: true };
    return { kind: "waiting", scheduleId, serial: o.serial, plant: o.plant, kWh, priceUSD, why };
  }

  const days: Day[] = [];
  for (let date = start; date <= today; date = addDays(date, 1)) {
    const hours: Hour[] = [];
    for (let l = 0; l < 24; l++) {
      const hid = labelFor(date, l);
      const isNow = hid === nowHour;
      const ended = parseHour(hid).getTime() + 3_600_000 <= now.getTime();
      const rs = readings.filter((r) => r.hour === hid).map(({ plant, kWh, meterSeq, source }) => ({ plant, kWh, meterSeq, source }));
      const os = [...offers.values()].filter((o) => o.hour === hid).sort((a, b) => a.priceUSD - b.priceUSD || a.serial - b.serial).map(({ offerId, plant, serial, kWh, priceUSD, rule }) => ({ offerId, plant, serial, kWh, priceUSD, rule }));
      const rj: Rejection[] = byType(issuerEvents, "reject")
        .filter((e) => e.data.hour === hid && typeof e.data.plant === "string")
        .map((e) => {
          const plant = e.data.plant as string;
          const meterSeq = num(e.data.meterSeq) ?? -1;
          return { plant, meterSeq, kWh: readingBySeq.get(`${plant}:${meterSeq}`)?.kWh ?? 0, reason: text(e.data.reason, 300) ?? "rejected" };
        });
      const d = decide(hid);
      let decision: Decision;
      if (d) decision = d;
      else if (!ended) decision = { kind: "none" };
      else decision = { kind: "dirty", why: "the buyer agent did not run for this hour, so no certificate covers it: dirty hour" };
      const state = decision.kind === "buy" ? (decision.plant === "roof-lagos" ? "real" : "bought") : decision.kind === "waiting" ? "waiting" : decision.kind === "dirty" ? "dirty" : "future";
      hours.push({ id: hid, date, lagos: l, state, isNow, readings: rs, offers: os, rejections: rj, decision });
    }
    days.push({ date, hours, book: bookFor(date) });
  }

  function bookFor(date: string): Book {
    const last = books.filter((e) => e.data.day === date).at(-1);
    const rate = [...byType(buyerEvents, "budget.resize"), ...byType(buyerEvents, "rate")].filter((e) => e.data.day === date).at(-1);
    return {
      budgetNGN: num(byType(buyerEvents, "budget.resize").find((e) => e.data.day === date)?.data.budgetNGN) ?? RULES.dailyBudgetNGN,
      rateNGN: num(rate?.data.usdcNgn) ?? 0,
      capUSD: usdNum(last?.data.capUSD) ?? 0,
      purchasesUSD: usdNum(last?.data.purchasesUSD) ?? 0,
      supplyFeesUSD: usdNum(last?.data.supplyFeesUSD) ?? 0,
      baseCallsUSD: usdNum(last?.data.baseCallsUSD) ?? 0,
      remainingUSD: usdNum(last?.data.remainingUSD) ?? 0,
    };
  }

  // Certificates: one per mint, traced through the offer, the sale and any burn.
  const certificates: Certificate[] = [];
  for (const e of mints) {
    const serial = e.data.serial;
    const plant = e.data.plant;
    const tx = txId(e.data.tx);
    if (typeof serial !== "number" || typeof plant !== "string" || !plantByName(plant) || !isHour(e.data.hour) || !tx) continue;
    const meterSeq = num(e.data.seq) ?? -1;
    const offer = offers.get(serial);
    const buy = buyBySerial.get(serial);
    let sale: Certificate["sale"];
    if (buy && txId(buy.data.tx)) sale = { tx: buy.data.tx as string, priceUSD: usdNum(buy.data.price) ?? 0 };
    else {
      for (const [offerId, w] of waitingByOffer) {
        const sid = id(w.data.scheduleId);
        const a = sid ? approved.get(sid) : undefined;
        if (parseOfferId(offerId)?.serial === serial && sid && a && txId(a.data.tx)) sale = { tx: a.data.tx as string, priceUSD: usdNum(w.data.priceUSD) ?? 0, viaSchedule: sid };
      }
    }
    certificates.push({
      serial,
      plant,
      hour: e.data.hour as string,
      kWh: typeof e.data.kWh === "string" && KWH.test(e.data.kWh) ? Number(e.data.kWh) : (num(e.data.kWh) ?? 0),
      meterSeq,
      readAt: readingBySeq.get(`${plant}:${meterSeq}`)?.at ?? e.at,
      mintTx: tx,
      offer: offer ? { offerId: offer.offerId, priceUSD: offer.priceUSD, rule: offer.rule } : undefined,
      sale,
      burnTx: burnBySerial.get(serial),
    });
  }
  certificates.sort((a, b) => a.serial - b.serial);

  const audit: AuditEntry[] = [...buyerEvents, ...issuerEvents, ...sellerEvents]
    .map(({ topic, seq, at, agent, type, data }) => ({ topic, seq, at, agent, type, data }))
    .sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);

  return { source: "testnet", asOf: now.toISOString(), nowHour, days, audit, certificates, ids };
}

/** Consensus seconds from which to read: one day before the window, so late posts for its first day count. */
export function readSince(now: Date): number {
  const first = addDays(lagosDate(now), -WINDOW_DAYS);
  return Math.floor(parseHour(labelFor(first, 0)).getTime() / 1000);
}
