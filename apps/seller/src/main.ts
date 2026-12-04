// Seller agent: one service for all plants. Posts each hour's reading to the plant's meter topic,
// then decides (rule.ts) whether the queued hours are worth the issuer's fee, and pays for issuance over x402.
//   pnpm seller --replay 2026-12-03 [--dishonest]     a Lagos calendar day, complete hours only
//   pnpm seller --live [--dishonest]                   each hour at :10, the previous hour
import path from "node:path";
import {
  ROOT,
  audit,
  cfg,
  closeAll,
  fromUnits,
  hbarNeeds,
  hbarShortfalls,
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
} from "@cleanhour/hedera";
import { weather, type HourWeather } from "@cleanhour/energy";
import { loadBook, saveBook, type Book } from "./book.ts";
import { computeReading } from "./readings.ts";
import { decide } from "./rule.ts";

const args = process.argv.slice(2);
const dishonest = args.includes("--dishonest");
const replayDate = args[args.indexOf("--replay") + 1];
const live = args.includes("--live");
if (!live && (!args.includes("--replay") || !replayDate)) {
  console.error("usage: pnpm seller --replay YYYY-MM-DD [--dishonest] | --live [--dishonest]");
  process.exit(1);
}

const plants = Object.keys(cfg.plants);
const seller = party("seller");
const sellerAudit = loadState().topics.audit.seller!;
const fee = toUnits(cfg.issuanceFeeUSD);
const pay = payingFetch(seller, fee); // can never pay more than the fee per call
const cacheDir = path.join(ROOT, "state", "weather");
const key = (plant: string, hour: string) => `${plant}:${hour}`;

async function weatherFor(hours: string[]): Promise<Record<string, Map<string, HourWeather>>> {
  const out: Record<string, Map<string, HourWeather>> = {};
  for (const p of plants) {
    const s = cfg.plants[p];
    if (s.simulated) out[p] = await weather(s.lat, s.lon, hours, { cacheDir });
  }
  return out;
}

async function ensureReading(book: Book, plant: string, hour: string, wx: Map<string, HourWeather> | undefined) {
  const k = key(plant, hour);
  if (book.readings[k]) return; // already posted: never post a second reading for an hour
  const r = await computeReading(plant, hour, { weather: wx ?? new Map(), dishonest });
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
  const body = (await res.json()) as { facilitator?: string; results: { hour: string; status: string; serial?: number; reason?: string }[] };
  for (const r of body.results) {
    book.requests[key(plant, r.hour)] = { status: r.status as "issued", serial: r.serial, reason: r.reason, paymentTx };
    console.log(`    -> ${plant} ${r.hour}: ${r.status}${r.serial !== undefined ? ` serial ${r.serial}` : ""}${r.reason ? ` (${r.reason})` : ""}`);
  }
  saveBook(book);
  await audit(sellerAudit, seller, "seller", "issue.request", `issue:${plant}:${items.map((i) => i.hour).join(",")}`, {
    plant,
    hours: items.map((i) => i.hour),
    why,
    fee: cfg.issuanceFeeUSD,
    paymentTx,
    facilitator: body.facilitator,
    results: body.results.map((r) => ({ hour: r.hour, status: r.status, serial: r.serial, reason: r.reason })),
  });
  if (paymentTx) console.log(`    fee ${cfg.issuanceFeeUSD} USD paid via ${body.facilitator ?? "?"} ${link.tx(paymentTx)}`);
  return true;
}

async function maybeIssue(book: Book, plant: string, hours: string[], endOfDay: boolean) {
  for (let guard = 0; guard < 30; guard++) {
    const q = queue(book, plant, hours);
    const d = decide(q.map((x) => x.value), fee, endOfDay, physics.batchMaxHours, physics.batchValueMultiple);
    if (d.action === "wait") return;
    if (d.action === "skip") {
      for (const x of q) book.requests[key(plant, x.hour)] = { status: "skipped", reason: d.why };
      saveBook(book);
      console.log(`    skip ${plant} ${q.map((x) => x.hour).join(",")}: ${d.why}`);
      await audit(sellerAudit, seller, "seller", "issue.skip", `skip:${plant}:${q.map((x) => x.hour).join(",")}`, {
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
  for (const p of plants) {
    const s = cfg.plants[p];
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
  const short = await hbarShortfalls(needs);
  console.log(`pre-flight: ~${certs} certificates, ${plan.messages} messages, facilitator ${facilitatorName}; HBAR needed ${JSON.stringify(needs)}`);
  if (short.length) throw new Error(`HBAR pre-flight failed, not starting:\n  ${short.join("\n  ")}\n  top up with pnpm setup (operator funds agents below half their target) or fund the account`);
}

async function processHours(hours: string[], dayHours: string[], endOfDay: boolean) {
  const book = loadBook();
  await preflight(book, hours);
  const wx = await weatherFor(hours);
  for (const h of hours) {
    console.log(`\n${h} (Lagos ${lagosRange(h)})`);
    await Promise.all(plants.map((p) => ensureReading(book, p, h, wx[p])));
    saveBook(book);
    for (const p of plants) await maybeIssue(book, p, dayHours, false);
  }
  if (endOfDay) {
    console.log("\nend of Lagos day");
    for (const p of plants) await maybeIssue(book, p, dayHours, true);
  }
  return book;
}

function summary(book: Book, dayHours: string[]) {
  console.log("\nsummary");
  for (const p of plants) {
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

try {
  if (!live) {
    const day = lagosDayHours(replayDate);
    const done = day.filter((h) => isComplete(h));
    console.log(`replay Lagos day ${replayDate} on ${cfg.network}: ${done.length}/24 hours complete${dishonest ? ", solar-sim DISHONEST" : ""}`);
    const book = await processHours(done, day, done.length === 24);
    summary(book, day);
  } else {
    console.log(`live on ${cfg.network}${dishonest ? ", solar-sim DISHONEST" : ""}`);
    const tick = async () => {
      const now = new Date();
      if (now.getUTCMinutes() < 10) return;
      const h = hourLabel(new Date(now.getTime() - 3_600_000));
      const lagosDate = new Date(new Date(`${h.slice(0, 13)}:00:00Z`).getTime() + 3_600_000).toISOString().slice(0, 10);
      const day = lagosDayHours(lagosDate);
      await processHours([h], day, h === day[23]);
    };
    await tick();
    setInterval(() => tick().catch((e) => console.error("tick failed:", (e as Error).message)), 5 * 60_000);
  }
} catch (e) {
  console.error(`seller failed: ${(e as Error).stack ?? e}`);
  process.exitCode = 1;
} finally {
  if (!live) closeAll();
}
