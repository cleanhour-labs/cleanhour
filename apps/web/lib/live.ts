// Testnet data: turns what the agents wrote to Hedera (meter, market and audit topics) into the
// same shapes the sample uses. Pure: the caller fetches the messages, so this is tested on fixtures.
// Every message is DATA. It is parsed strictly, accepted only from the account allowed to send it
// (the mirror's payer, not a field in the message), and never followed as an instruction.
import { PLANTS, RULES, isSource, isStorage } from "./config.ts";
import { addDays, hourLabel, labelFor, lagosDate, lagosOf, parseHour } from "./time.ts";
import type { AuditEntry, Book, Certificate, DataSet, Day, Decision, Hour, Ids, OfferView, PlanShift, Reading, Rejection, Rule } from "./types.ts";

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
  /** Plants read from a real meter by the vendor's cloud (roof-lagos and signed-up Deye/Enode plants): their hours show as real. */
  realPlants?: string[];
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
  return m && isSource(m[1]) ? { plant: m[1], hour: m[2], serial: Number(m[3]) } : null;
}

export interface Event {
  topic: "buyer" | "issuer" | "seller";
  seq: number;
  at: string;
  agent: string;
  type: string;
  data: Record<string, unknown>;
}

export function parseEvents(topic: Event["topic"], msgs: Msg[], allowed: Set<string>): Event[] {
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

/** Serials repeat across testnet runs, so an offer is known by its plant, hour and serial together. */
const offerKey = (plant: string, hour: string, serial: number) => `${plant}|${hour}|${serial}`;

function parseMarket(msgs: Msg[], ids: Ids) {
  const offers = new Map<string, MarketOffer>(); // latest revision per plant, hour and serial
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
    // Generation certificates are sold by the seller, stored energy only by the battery.
    const from = isStorage(o.plant) ? ids.accounts.battery : ids.accounts.seller;
    if (!from || m.payer !== from) continue;
    if (x.type === "offer") {
      const kWh = typeof x.kWh === "string" && KWH.test(x.kWh) ? Number(x.kWh) : undefined;
      const price = usdNum(x.priceUSD);
      if (kWh === undefined || price === undefined || x.plant !== o.plant || x.hour !== o.hour || x.serial !== o.serial) continue;
      if (x.rule !== "scarce" && x.rule !== "normal" && x.rule !== "storage") continue;
      if ((x.rule === "storage") !== isStorage(o.plant)) continue;
      const rev = Number(String(x.offerId).split(":r").at(-1));
      const k = offerKey(o.plant, o.hour, o.serial);
      const prev = offers.get(k);
      if (!prev || rev >= prev.rev) offers.set(k, { offerId: x.offerId as string, plant: o.plant, serial: o.serial, kWh, priceUSD: price, rule: x.rule as Rule, hour: o.hour, rev, seq: m.seq });
    } else if (x.type === "decline") {
      const reason = text(x.reason, 200);
      if (reason) declines.set(x.offerId as string, reason);
    }
  }
  return { offers, declines };
}

// ---------- building the view ----------

const SCHEDULE_LIFE_MS = 25 * 3_600_000;

/** Hour steps in the buyer's book. Older runs used none/large/supply-unavailable; they map onto the same outcomes. */
const HOUR_ACTIONS = new Set(["spot", "schedule", "dirty", "budget-stop", "none", "large", "supply-unavailable"]);

const serialsOf = (d: Record<string, unknown>): number[] =>
  (Array.isArray(d.serials) ? d.serials : d.serial !== undefined ? [d.serial] : []).filter((n): n is number => Number.isInteger(n) && (n as number) > 0).slice(0, 100);
const offerIdsOf = (d: Record<string, unknown>): string[] =>
  (Array.isArray(d.offerIds) ? d.offerIds : typeof d.offerId === "string" ? [d.offerId] : []).filter((x): x is string => typeof x === "string").slice(0, 20);
const hourOf = (d: Record<string, unknown>): string | undefined => (isHour(d.hour) ? (d.hour as string) : parseOfferId(offerIdsOf(d)[0])?.hour);
const reasonsOf = (d: Record<string, unknown>): string[] =>
  (Array.isArray(d.reasons) ? d.reasons : [d.reason]).map((r) => text(r, 300)).filter((r): r is string => !!r).slice(0, 5);

function groupBy<T>(items: T[], key: (x: T) => string | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of items) {
    const k = key(x);
    if (k !== undefined) m.set(k, [...(m.get(k) ?? []), x]);
  }
  return m;
}

interface Minted {
  serial: number;
  plant: string;
  hour: string;
  kWh: number;
  meterSeq: number;
  tx: string;
  at: string;
}

export function buildLive(input: LiveInput): DataSet {
  const real = new Set(["roof-lagos", ...(input.realPlants ?? [])]);
  const { ids, now } = input;
  const nowHour = hourLabel(now);
  const today = lagosDate(now);
  const acc = ids.accounts;

  const buyerEvents = parseEvents("buyer", assemble(input.audit.buyer), new Set([acc.buyer, ...(acc.treasury ? [acc.treasury] : [])]));
  const issuerEvents = parseEvents("issuer", assemble(input.audit.issuer), new Set([acc.issuer]));
  const sellerEvents = parseEvents("seller", assemble(input.audit.seller), new Set([acc.seller]));
  const readings: MeterReading[] = PLANTS.flatMap((p) => parseReadings(p.name, assemble(input.meter[p.name] ?? []), acc.seller));
  const { offers, declines } = parseMarket(assemble(input.market), ids);

  const byType = (evs: Event[], type: string) => evs.filter((e) => e.type === type);
  const readingBySeq = new Map(readings.map((r) => [`${r.plant}:${r.meterSeq}`, r]));

  // Certificates as minted: one mint may cover several serials (chunks of at most 100 kWh). Older mints had one serial.
  const minted = new Map<number, Minted>();
  for (const e of byType(issuerEvents, "mint")) {
    const plant = e.data.plant;
    const tx = txId(e.data.tx);
    if (typeof plant !== "string" || !isSource(plant) || !isHour(e.data.hour) || !tx) continue;
    const meterSeq = num(e.data.seq) ?? -1;
    const chunks = Array.isArray(e.data.chunks) ? (e.data.chunks as Record<string, unknown>[]) : [{ serial: e.data.serial, kWh: e.data.kWh }];
    for (const c of chunks.slice(0, 100)) {
      if (!c || typeof c !== "object" || !Number.isInteger(c.serial)) continue;
      const kWh = typeof c.kWh === "string" && KWH.test(c.kWh) ? Number(c.kWh) : (num(c.kWh) ?? 0);
      minted.set(c.serial as number, { serial: c.serial as number, plant, hour: e.data.hour as string, kWh, meterSeq, tx, at: e.at });
    }
  }
  // A minted serial takes only the offer for its own plant and hour; a serial with no mint falls back to its newest offer.
  const newestOffer = new Map<number, MarketOffer>();
  for (const o of offers.values()) if ((newestOffer.get(o.serial)?.seq ?? -1) < o.seq) newestOffer.set(o.serial, o);
  const offerOf = (serial: number) => {
    const m = minted.get(serial);
    return m ? offers.get(offerKey(m.plant, m.hour, serial)) : newestOffer.get(serial);
  };
  const plantOf = (serial: number) => minted.get(serial)?.plant ?? offerOf(serial)?.plant;
  const kwhOfSerial = (serial: number) => offerOf(serial)?.kWh ?? minted.get(serial)?.kWh ?? 0;
  const plantsOf = (serials: number[]) => [...new Set(serials.map(plantOf).filter((p): p is string => !!p))];

  const books = byType(buyerEvents, "book");
  const buysByHour = groupBy(byType(buyerEvents, "buy"), (e) => hourOf(e.data));
  const buyBySerial = new Map<number, Event>();
  for (const e of byType(buyerEvents, "buy")) for (const s of serialsOf(e.data)) buyBySerial.set(s, e);
  const waitingByHour = groupBy(byType(buyerEvents, "schedule.waiting"), (e) => hourOf(e.data));
  const createBySchedule = new Map<string, Event>();
  const scheduleBySerial = new Map<number, string>();
  // schedule.create and schedule.waiting both name the schedule's certificates; create wins when both do.
  for (const e of [...byType(buyerEvents, "schedule.waiting"), ...byType(buyerEvents, "schedule.create")]) {
    const sid = id(e.data.scheduleId);
    if (!sid) continue;
    if (e.type === "schedule.create" || !createBySchedule.has(sid)) createBySchedule.set(sid, e);
    for (const s of serialsOf(e.data)) scheduleBySerial.set(s, sid);
  }
  const priceOf = (d: Record<string, unknown>) => usdNum(d.priceUSD) ?? usdNum(d.price);
  const approved = new Map<string, Event>();
  for (const e of byType(buyerEvents, "schedule.approved")) if (id(e.data.scheduleId)) approved.set(e.data.scheduleId as string, e);
  const cancelled = new Set(byType(buyerEvents, "schedule.cancel").map((e) => id(e.data.scheduleId)).filter(Boolean) as string[]);
  const notes = new Map<string, string>();
  for (const e of byType(buyerEvents, "untrusted-note")) {
    const note = text(e.data.note, 500);
    if (typeof e.data.offerId === "string" && note) notes.set(e.data.offerId, note);
  }
  const refusedByHour = groupBy(
    byType(buyerEvents, "reject").filter((e) => typeof e.data.offerId === "string" && typeof e.data.plant === "string"),
    (e) => hourOf(e.data),
  );
  const burnBySerial = new Map<number, string>();
  for (const e of byType(issuerEvents, "burn")) for (const s of serialsOf(e.data)) if (txId(e.data.tx)) burnBySerial.set(s, e.data.tx as string);
  for (const e of byType(buyerEvents, "retire.burned")) for (const s of serialsOf(e.data)) if (txId(e.data.burnTx) && !burnBySerial.has(s)) burnBySerial.set(s, e.data.burnTx as string);

  // Window: up to a week, starting at the first day the agents wrote anything for.
  const activity = [
    ...books.map((e) => (typeof e.data.day === "string" && DAY.test(e.data.day) ? e.data.day : undefined)),
    ...readings.map((r) => lagosOf(r.hour).date),
  ].filter((d): d is string => !!d && d <= today);
  const earliest = addDays(today, -(WINDOW_DAYS - 1));
  const first = activity.length ? activity.reduce((a, b) => (a < b ? a : b)) : today;
  const start = first > earliest ? first : earliest;
  // Before the agents' first reading or decision nothing was supposed to run: those hours are blank, not dirty.
  const hourMarks = [...readings.map((r) => r.hour), ...books.filter((e) => HOUR_ACTIONS.has(String(e.data.action))).map((e) => e.data.hour)].filter(isHour);
  const firstHour = hourMarks.length ? hourMarks.reduce((a, b) => (a < b ? a : b)) : null;

  function stepFor(hourId: string): Event | undefined {
    return books.filter((e) => e.data.hour === hourId && HOUR_ACTIONS.has(String(e.data.action))).at(-1);
  }
  /** The newest entry for an hour, a resumed run's "already-handled" included: it carries the final load and coverage. */
  function latestFor(hourId: string): Event | undefined {
    return books.filter((e) => e.data.hour === hourId && (HOUR_ACTIONS.has(String(e.data.action)) || e.data.action === "already-handled")).at(-1);
  }

  function decide(hourId: string, step: Event | undefined, latest: Event | undefined): Decision | null {
    if (!step) return null;
    const action = String(step.data.action);
    const why = text(step.data.why, 300) ?? "";
    if (action === "dirty" || action === "none") return { kind: "dirty", why: why || "no clean certificate bought" };
    if (action === "supply-unavailable") return { kind: "dirty", why: "the supply feed did not answer" };
    if (action === "budget-stop") return { kind: "dirty", why: why || "the day's budget is spent", overBudget: true };
    if (action === "spot") {
      const buys = (buysByHour.get(hourId) ?? []).filter((b) => txId(b.data.tx));
      if (!buys.length) {
        const offerId = offerIdsOf(step.data)[0];
        const declined = offerId ? declines.get(offerId) : undefined;
        return { kind: "dirty", why: declined ? `the seller declined: ${declined}` : why || "the spot buy did not complete" };
      }
      const serials = buys.flatMap((b) => serialsOf(b.data));
      return {
        kind: "buy",
        serial: serials[0] ?? 0,
        serials,
        plant: plantsOf(serials).join(" + ") || "unknown",
        kWh: serials.reduce((s, x) => s + kwhOfSerial(x), 0),
        priceUSD: buys.reduce((s, b) => s + (usdNum(b.data.price) ?? 0), 0),
        tx: buys.at(-1)!.data.tx as string,
        why,
        partial: (latest ?? step).data.clean === false,
      };
    }
    // schedule (older runs: "large"): a 2-of-2 buy that waits for the human's signature.
    const w = (waitingByHour.get(hourId) ?? []).at(-1);
    const scheduleId = w && id(w.data.scheduleId);
    if (!w || !scheduleId) return { kind: "dirty", why: why || "the seller did not co-sign the large buy in time" };
    const create = createBySchedule.get(scheduleId);
    const serials = create && serialsOf(create.data).length ? serialsOf(create.data) : serialsOf(w.data);
    const priceUSD = priceOf(w.data) ?? (create ? priceOf(create.data) : undefined) ?? 0;
    const kWh = num(w.data.kWh) ?? serials.reduce((s, x) => s + kwhOfSerial(x), 0);
    const plant = plantsOf(serials).join(" + ") || parseOfferId(offerIdsOf(w.data)[0])?.plant || "unknown";
    if (cancelled.has(scheduleId)) return { kind: "dirty", why: `large buy cancelled (schedule ${scheduleId})`, refusedPriceUSD: priceUSD };
    const atx = txId(approved.get(scheduleId)?.data.tx);
    if (atx) return { kind: "buy", serial: serials[0] ?? 0, serials, plant, kWh, priceUSD, tx: atx, why, approved: true };
    // A schedule expires unsigned 24 hours after the hour it was created in (packages/hedera approval.ts).
    const created = Date.parse((create ?? w).at);
    if (Number.isFinite(created) && now.getTime() > created + SCHEDULE_LIFE_MS) return { kind: "dirty", why: `large buy expired unsigned (schedule ${scheduleId})`, refusedPriceUSD: priceUSD };
    return { kind: "waiting", scheduleId, serial: serials[0] ?? 0, serials, plant, kWh, priceUSD, why };
  }

  function bookFor(date: string): Book {
    const last = books.filter((e) => e.data.day === date && usdNum(e.data.capUSD) !== undefined).at(-1);
    const resize = byType(buyerEvents, "budget.resize").filter((e) => e.data.day === date).at(-1);
    const rate = [...byType(buyerEvents, "rate"), ...(resize ? [resize] : [])].filter((e) => e.data.day === date).at(-1);
    return {
      budgetNGN: num(resize?.data.budgetNGN) ?? RULES.dailyBudgetNGN,
      rateNGN: num(rate?.data.usdcNgn) ?? 0,
      capUSD: usdNum(last?.data.capUSD) ?? 0,
      purchasesUSD: usdNum(last?.data.purchasesUSD) ?? 0,
      supplyFeesUSD: usdNum(last?.data.supplyFeesUSD) ?? 0,
      baseCallsUSD: usdNum(last?.data.baseCallsUSD) ?? 0,
      remainingUSD: usdNum(last?.data.remainingUSD) ?? 0,
    };
  }

  function shiftsFor(date: string): PlanShift[] {
    const plan = byType(buyerEvents, "plan").filter((e) => e.data.day === date).at(-1);
    const list = plan && Array.isArray(plan.data.shifts) ? (plan.data.shifts as Record<string, unknown>[]) : [];
    const out: PlanShift[] = [];
    for (const x of list.slice(0, 10)) {
      const job = text(x?.job, 60);
      const from = text(x?.from, 10);
      const to = text(x?.to, 10);
      if (job && from && to) out.push({ job, from, to, why: text(x.why, 200) });
    }
    // Later moves during the day: the newest one per job wins.
    for (const e of byType(buyerEvents, "plan.shift")) {
      const job = text(e.data.job, 60);
      const to = text(e.data.to, 10);
      if (!job || !to || !isHour(e.data.at) || lagosOf(e.data.at as string).date !== date) continue;
      const prev = out.find((x) => x.job === job);
      if (prev) prev.to = to;
      else if (text(e.data.from, 10)) out.push({ job, from: e.data.from as string, to });
    }
    return out.slice(0, 10);
  }

  function coverageFor(date: string): Day["coverage"] {
    const c = byType(buyerEvents, "coverage").filter((e) => e.data.day === date).at(-1);
    const cleanHours = num(c?.data.cleanHours);
    const matchedShare = num(c?.data.matchedShare);
    const baselineMatchedShare = num(c?.data.baselineMatchedShare);
    if (cleanHours === undefined || matchedShare === undefined || baselineMatchedShare === undefined) return undefined;
    // With a battery in the day, the buyer also reports the same day replayed without it.
    const s = c?.data.storage && typeof c.data.storage === "object" ? (c.data.storage as Record<string, unknown>) : undefined;
    const withBattery = num(s?.withBattery);
    const withoutBattery = num(s?.withoutBattery);
    return { cleanHours, matchedShare, baselineMatchedShare, ...(withBattery !== undefined && withoutBattery !== undefined ? { storage: { withBattery, withoutBattery } } : {}) };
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
          const kWh = typeof e.data.kWh === "string" && KWH.test(e.data.kWh) ? Number(e.data.kWh) : (readingBySeq.get(`${plant}:${meterSeq}`)?.kWh ?? 0);
          return { plant, meterSeq, kWh, reason: text(e.data.reason, 300) ?? "rejected" };
        });
      const refused = (refusedByHour.get(hid) ?? []).map((e) => ({ offerId: e.data.offerId as string, plant: e.data.plant as string, reasons: reasonsOf(e.data), note: notes.get(e.data.offerId as string) }));
      const step = stepFor(hid);
      const latest = latestFor(hid);
      const loadKwh = num(latest?.data.loadKwh);
      const d = decide(hid, step, latest);
      let decision: Decision;
      if (d) decision = d;
      else if (!ended || !firstHour || hid < firstHour) decision = { kind: "none" };
      else decision = { kind: "dirty", why: "the buyer agent did not run for this hour" };
      const state: Hour["state"] =
        decision.kind === "buy"
          ? decision.partial
            ? "dirty"
            : decision.plant.split(" + ").some((p) => real.has(p))
              ? "real"
              : "bought"
          : decision.kind === "waiting"
            ? "waiting"
            : decision.kind === "dirty"
              ? "dirty"
              : "future";
      hours.push({
        id: hid,
        date,
        lagos: l,
        state,
        isNow,
        readings: rs,
        offers: os,
        rejections: rj,
        refused,
        load: loadKwh !== undefined ? { kWh: loadKwh, covered: num(latest?.data.boughtKwh) ?? 0 } : undefined,
        decision,
      });
    }
    days.push({ date, hours, book: bookFor(date), shifts: shiftsFor(date), coverage: coverageFor(date) });
  }

  // Certificates: one per serial, traced through the offer, the sale (spot or a signed schedule) and the burn.
  const certificates: Certificate[] = [];
  for (const m of minted.values()) {
    const offer = offerOf(m.serial);
    const buy = buyBySerial.get(m.serial);
    let sale: Certificate["sale"];
    if (buy && txId(buy.data.tx)) {
      const n = serialsOf(buy.data).length || 1;
      sale = { tx: buy.data.tx as string, priceUSD: offer?.priceUSD ?? (usdNum(buy.data.price) ?? 0) / n };
    } else {
      const sid = scheduleBySerial.get(m.serial);
      const create = sid ? createBySchedule.get(sid) : undefined;
      const atx = sid ? txId(approved.get(sid)?.data.tx) : undefined;
      if (sid && create && atx) {
        const n = serialsOf(create.data).length || 1;
        sale = { tx: atx, priceUSD: offer?.priceUSD ?? (priceOf(create.data) ?? 0) / n, viaSchedule: sid };
      }
    }
    certificates.push({
      serial: m.serial,
      plant: m.plant,
      hour: m.hour,
      kWh: m.kWh,
      meterSeq: m.meterSeq,
      readAt: readingBySeq.get(`${m.plant}:${m.meterSeq}`)?.at ?? m.at,
      mintTx: m.tx,
      offer: offer ? { offerId: offer.offerId, priceUSD: offer.priceUSD, rule: offer.rule } : undefined,
      sale,
      burnTx: burnBySerial.get(m.serial),
    });
  }
  certificates.sort((a, b) => a.serial - b.serial);

  const audit: AuditEntry[] = [...buyerEvents, ...issuerEvents, ...sellerEvents]
    .map(({ topic, seq, at, agent, type, data }) => ({ topic, seq, at, agent, type, data }))
    .sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);

  // Who approves large buys: the latest vault.approver entry the buyer wrote (a wallet such as HashPack).
  const va = byType(buyerEvents, "vault.approver").at(-1);
  const approver = va && id(va.data.vault) && id(va.data.approver) ? { vault: va.data.vault as string, wallet: va.data.approver as string } : undefined;
  return { source: "testnet", asOf: now.toISOString(), nowHour, days, audit, certificates, ids, ...(approver ? { approver } : {}) };
}

/** Consensus seconds from which to read: one day before the window, so late posts for its first day count. */
export function readSince(now: Date): number {
  const first = addDays(lagosDate(now), -WINDOW_DAYS);
  return Math.floor(parseHour(labelFor(first, 0)).getTime() / 1000);
}
