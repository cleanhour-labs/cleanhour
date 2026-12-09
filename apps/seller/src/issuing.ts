// Seller M2 logic: post readings, decide which hours are worth the issuance fee, pay the issuer over x402.
// Used by the seller CLI (main.ts) and the market replay.
import path from "node:path";
import {
  ROOT,
  audit,
  cfg,
  closeAll,
  fromUnits,
  hbarNeeds,
  hbarShortfalls,
  refillShort,
  hourLabel,
  isComplete,
  issuerUrl,
  lagosDayHours,
  lagosRange,
  link,
  loadState,
  party,
  payingFetch,
  postReading,
  priceUnits,
  physics,
  toUnits,
  currentSeller,
  plantSpec,
} from "@cleanhour/hedera";
import { weather, type HourWeather } from "@cleanhour/energy";
import { loadBook, saveBook, type Book } from "./book.ts";
import { computeReading } from "./readings.ts";
import { decide } from "./rule.ts";

let dishonest = false;
/** solar-sim posts 20 % of capacity at night (the demo's lie); the issuer rejects it. */
export function setDishonest(on: boolean) {
  dishonest = on;
}

// CLEANHOUR_PLANTS=roof-lagos limits a run to some plants (mainnet roof-only minting); default all.
const only = (process.env.CLEANHOUR_PLANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
/** The plants this run sells for: a signed-up plant's agent sells only its own plant; the fleet seller sells the fleet. */
const plantsNow = () => {
  const own = currentSeller();
  return own ? [own.name] : Object.keys(cfg.plants).filter((p) => !only.length || only.includes(p));
};
const seller = () => party("seller");
const sellerAudit = () => loadState().topics.audit.seller!;
const fee = toUnits(cfg.issuanceFeeUSD);
const payers = new Map<string, ReturnType<typeof payingFetch>>();
/** x402 payer for the current seller (fleet or plant agent): can never pay more than the fee per call. */
const pay: ReturnType<typeof payingFetch> = (...args) => {
  const s = seller();
  if (!payers.has(s.id.toString())) payers.set(s.id.toString(), payingFetch(s, fee));
  return payers.get(s.id.toString())!(...args);
};
const cacheDir = path.join(ROOT, "state", "weather");
const key = (plant: string, hour: string) => `${plant}:${hour}`;

async function weatherFor(hours: string[]): Promise<Record<string, Map<string, HourWeather>>> {
  const out: Record<string, Map<string, HourWeather>> = {};
  for (const p of plantsNow()) {
    const s = plantSpec(p)!;
    if (s.simulated) out[p] = await weather(s.lat, s.lon, hours, { cacheDir });
  }
  return out;
}

async function ensureReading(book: Book, plant: string, hour: string, wx: Map<string, HourWeather> | undefined) {
  const k = key(plant, hour);
  if (book.readings[k]) return; // already posted: never post a second reading for an hour
  const r = await computeReading(plant, hour, { weather: wx ?? new Map(), dishonest });
  if (!r) return; // a push meter sent nothing for this hour (yet): tried again next pass
  const { seq, txId } = await postReading(r);
  book.readings[k] = { seq, kWh: r.kWh, avgW: r.avgW, coveredSec: r.coveredSec, tx: txId };
  const cov = r.coveredSec < 3000 ? ` (coverage ${Math.round(r.coveredSec / 60)} min, measured part only)` : "";
  console.log(`  ${plant.padEnd(10)} ${r.kWh.padStart(10)} kWh  seq ${seq}${cov}`);
}

function queue(book: Book, plant: string, hours: string[]) {
  return hours
    .filter((h) => {
      const r = book.readings[key(plant, h)];
      const q = book.requests[key(plant, h)];
      // "requested" with no result = a run stopped mid-request: send again (the issuer answers duplicate if it minted)
      return r && r.avgW >= physics.sellerZeroBelowW && (!q || q.status === "requested");
    })
    .map((h) => ({ hour: h, seq: book.readings[key(plant, h)].seq, value: priceUnits(book.readings[key(plant, h)].kWh, cfg.usdPerMWh) }));
}

async function requestIssue(book: Book, plant: string, items: { hour: string; seq: number }[], why: string) {
  for (const it of items) book.requests[key(plant, it.hour)] = { status: "requested" };
  saveBook(book); // marked before paying: a crash can cost at most one extra fee, never a double reading
  const payload = JSON.stringify({ plant, items: items.map((i) => ({ hour: i.hour, meterSeq: i.seq })) });
  let res: Response | null = null;
  let lastErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      res = await pay(`${issuerUrl}/issue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(120_000),
      });
      // A 402 that still carries an error (facilitator unreachable) or a 5xx is transient: nothing was settled.
      if (res.ok || (res.status !== 402 && res.status < 500)) break;
      lastErr = `issuer ${res.status}: ${(await res.text()).slice(0, 200)}`;
    } catch (e) {
      lastErr = (e as Error).message;
    }
    res = null;
    console.log(`    attempt ${attempt} failed (${lastErr}), retrying`);
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  const header = res?.headers.get("payment-response");
  const paymentTx = header ? (JSON.parse(Buffer.from(header, "base64").toString()) as { transaction?: string }).transaction : undefined;
  if (!res || !res.ok) {
    for (const it of items) delete book.requests[key(plant, it.hour)];
    saveBook(book);
    const why = res ? `issuer ${res.status}: ${(await res.text()).slice(0, 200)}` : lastErr;
    console.log(`    gave up for now, hours stay queued: ${why}`);
    return false;
  }
  const body = (await res.json()) as { facilitator?: string; results: { hour: string; status: string; serials?: number[]; reason?: string }[] };
  for (const r of body.results) {
    book.requests[key(plant, r.hour)] = { status: r.status as "issued", serials: r.serials, reason: r.reason, paymentTx };
    const s = r.serials ?? [];
    console.log(`    -> ${plant} ${r.hour}: ${r.status}${s.length ? ` ${s.length} cert${s.length > 1 ? "s" : ""} (serials ${s.length > 3 ? `${s[0]}..${s.at(-1)}` : s.join(",")})` : ""}${r.reason ? ` (${r.reason})` : ""}`);
  }
  saveBook(book);
  await audit(sellerAudit(), seller(), "seller", "issue.request", `issue:${plant}:${items.map((i) => i.hour).join(",")}`, {
    plant,
    hours: items.map((i) => i.hour),
    why,
    fee: cfg.issuanceFeeUSD,
    paymentTx,
    facilitator: body.facilitator,
    results: body.results.map((r) => ({ hour: r.hour, status: r.status, serials: r.serials, reason: r.reason })),
  });
  if (paymentTx) console.log(`    fee ${cfg.issuanceFeeUSD} USD paid via ${body.facilitator ?? "?"} ${link.tx(paymentTx)}`);
  return true;
}

async function maybeIssue(book: Book, plant: string, hours: string[], endOfDay: boolean) {
  for (let guard = 0; guard < 30; guard++) {
    const q = queue(book, plant, hours);
    const d = decide(q.map((x) => x.value), fee, endOfDay, physics.batchMaxHours, ("batchValueMultiple" in cfg ? (cfg as { batchValueMultiple?: bigint }).batchValueMultiple : undefined) ?? physics.batchValueMultiple);
    if (d.action === "wait") return;
    if (d.action === "skip") {
      for (const x of q) book.requests[key(plant, x.hour)] = { status: "skipped", reason: d.why };
      saveBook(book);
      console.log(`    skip ${plant} ${q.map((x) => x.hour).join(",")}: ${d.why}`);
      await audit(sellerAudit(), seller(), "seller", "issue.skip", `skip:${plant}:${q.map((x) => x.hour).join(",")}`, {
        plant,
        hours: q.map((x) => x.hour),
        worth: fromUnits(q.reduce((a, x) => a + x.value, 0n)),
        fee: cfg.issuanceFeeUSD,
        why: d.why,
      });
      return;
    }
    console.log(`    send ${plant} x${d.count}: ${d.why}`);
    if (!(await requestIssue(book, plant, q.slice(0, d.count), d.why))) return; // try again on the next pass
  }
}

/**
 * HBAR pre-flight: estimate this run's fees (mints, topic messages, x402 settlements) and refuse to
 * start if the issuer, seller or our facilitator's fee payer is short. Estimates high on purpose:
 * every hour with sun (solar) or any wind (wind) is counted as a certificate.
 */
async function preflight(book: Book, hours: string[]) {
  let certs = 0;
  let newReadings = 0;
  for (const p of plantsNow()) {
    const s = plantSpec(p)!;
    const wx = s.tech === "solar" ? await weather(s.lat, s.lon, hours, { cacheDir }) : null;
    for (const h of hours) {
      const k = key(p, h);
      if (book.requests[k] && book.requests[k].status !== "requested") continue;
      const r = book.readings[k];
      if (!r) newReadings++;
      if (r) certs += r.avgW >= physics.sellerZeroBelowW ? 1 : 0;
      else certs += wx ? ((wx.get(h)?.ghi ?? 0) > 0 ? 1 : 0) : 1;
    }
  }
  let facilitatorName = "unknown";
  try {
    const h = (await (await fetch(`${issuerUrl}/health`, { signal: AbortSignal.timeout(5000) })).json()) as { facilitator?: string };
    facilitatorName = h.facilitator ?? facilitatorName;
  } catch {
    console.log("pre-flight: issuer /health unreachable; facilitator fee payer not checked");
  }
  const plan = { certs, messages: newReadings + certs, settles: certs };
  const needs = hbarNeeds(plan, facilitatorName === "own");
  let short = await hbarShortfalls(needs);
  if (short.length) {
    const refilled = await refillShort(needs).catch((e) => (console.log(`refill failed: ${(e as Error).message}`), [] as string[]));
    short = short.filter((s) => !refilled.some((r) => s.startsWith(`${r} `)));
  }
  console.log(`pre-flight: ~${certs} certificates, ${plan.messages} messages, facilitator ${facilitatorName}; HBAR needed ${JSON.stringify(needs)}`);
  if (short.length) throw new Error(`HBAR pre-flight failed, not starting:\n  ${short.join("\n  ")}\n  top up with pnpm setup (operator funds agents below half their target) or fund the account`);
}

export async function processHours(hours: string[], dayHours: string[], endOfDay: boolean) {
  const book = loadBook();
  await preflight(book, hours);
  const wx = await weatherFor(hours);
  for (const h of hours) {
    console.log(`\n${h} (Lagos ${lagosRange(h)})`);
    await Promise.all(plantsNow().map((p) => ensureReading(book, p, h, wx[p])));
    saveBook(book);
    for (const p of plantsNow()) await maybeIssue(book, p, dayHours, false);
  }
  if (endOfDay) {
    console.log("\nend of Lagos day");
    for (const p of plantsNow()) await maybeIssue(book, p, dayHours, true);
  }
  return book;
}

export function summary(book: Book, dayHours: string[]) {
  console.log("\nsummary");
  for (const p of plantsNow()) {
    const c = { readings: 0, issued: 0, rejected: 0, skipped: 0, zero: 0, waiting: 0 };
    for (const h of dayHours) {
      const r = book.readings[key(p, h)];
      if (!r) continue;
      c.readings++;
      const q = book.requests[key(p, h)];
      if (!q) r.avgW < physics.sellerZeroBelowW ? c.zero++ : c.waiting++;
      else if (q.status === "issued" || q.status === "duplicate") c.issued++;
      else if (q.status === "rejected") c.rejected++;
      else if (q.status === "skipped") c.skipped++;
      else c.waiting++; // "requested" without a result: resent on the next run
    }
    console.log(`  ${p.padEnd(10)} ${JSON.stringify(c)}`);
  }
}
