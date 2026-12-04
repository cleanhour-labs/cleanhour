// pnpm live [--dishonest]: the whole market in REAL time. Every hour at :10 the hour that just ended goes through
// the same steps as a replay step (reading → certify → offers → buyer checks/buys/retires → ENS last-reading).
// At the Lagos day boundary the buyer closes the old day (coverage, explanation, retire held) and plans the new
// one. On start it catches up the finished hours of the current Lagos day (every step is idempotent).
// The issuer (pnpm issuer) must be running. Stop with Ctrl+C; restart any time.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg, closeAll, hourLabel, isComplete, issuerUrl, lagosDate, lagosDayHours, lagosRange, link, loadState } from "@cleanhour/hedera";
import { MarketReader, marketTopic } from "@cleanhour/market";
import { meterBalanceCheck } from "@cleanhour/ens";
import { processHours, setDishonest } from "../apps/seller/src/issuing.ts";
import { handleAccepts, postFakeOffer, postOffers, settleSold } from "../apps/seller/src/market.ts";
import { flushEns, updateLastReadings } from "../apps/seller/src/ens.ts";
import { Buyer } from "../apps/buyer/src/agent.ts";
import { Battery } from "../apps/battery/src/agent.ts";
import { takeLock } from "./lock.ts";

const dishonest = process.argv.includes("--dishonest");
setDishonest(dishonest);
takeLock(`live${dishonest ? " --dishonest" : ""}`);

const st = loadState();
const parties = { seller: st.accounts.seller!, buyer: st.accounts.buyer!, battery: st.accounts.battery };
const withBattery = process.argv.includes("--battery");
const budgetArg = process.argv.indexOf("--budget");
const budgetNGN = budgetArg >= 0 ? Number(process.argv[budgetArg + 1]) : cfg.dailyBudgetNGN;
if (!(budgetNGN > 0)) {
  console.error("--budget <NGN> must be a positive number");
  process.exit(1);
}
console.log(`RUN BUDGET: ₦${budgetNGN}${budgetNGN === cfg.dailyBudgetNGN ? " (default)" : ` (default ₦${cfg.dailyBudgetNGN})`}; battery ${withBattery ? "ON" : "off"}`);
const sellerReader = new MarketReader(parties);
const buyer = new Buyer(new MarketReader(parties), console.log, { budgetNGN });
const battery = withBattery ? new Battery(new MarketReader(parties)) : null;
const batteryReader = new MarketReader(parties);
const RUN_AT_MINUTE = 10; // data for the hour is in by then (Deye frames, Open-Meteo, mirror)
const log = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)}Z ${s}`);

const health = await fetch(`${issuerUrl}/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null);
if (!health?.ok) {
  console.error(`issuer not reachable at ${issuerUrl}: start it with pnpm issuer`);
  process.exit(1);
}
const short = await meterBalanceCheck(24).catch((e) => [`meter balance check failed: ${(e as Error).message}`]);
if (short.length) console.log(`warning (ENS last-reading may fail):\n  ${short.join("\n  ")}`);
log(`live market on ${cfg.network}${dishonest ? ", solar-sim DISHONEST" : ""}; issuer via ${health.facilitator}; market ${link.topic(marketTopic())}`);

// The seller answers buyer accepts in the background, through the market topic only.
let sellerBusy = false;
setInterval(async () => {
  if (sellerBusy) return;
  sellerBusy = true;
  try {
    await handleAccepts(sellerReader);
    if (battery) await handleAccepts(batteryReader, log, "battery");
  } catch (e) {
    log(`seller loop: ${(e as Error).message}`);
  } finally {
    sellerBusy = false;
  }
}, 2000);

const started = new Set<string>(); // Lagos days planned in this process
const fakes = new Set<string>(); // Lagos days the dishonest seller already posted its fake offer

async function ensureDay(day: string) {
  if (started.has(day)) return;
  log(`start of Lagos day ${day}`);
  await buyer.startDay(day, lagosDayHours(day));
  await battery?.startDay(day, lagosDayHours(day)).catch((e) => console.log(`battery: plan failed: ${(e as Error).message}`));
  started.add(day);
}

/** Exactly one replay step, for an hour that has ended. */
async function runHour(h: string) {
  const day = lagosDate(h);
  const dayHours = lagosDayHours(day);
  await ensureDay(day);
  log(`hour ${h} (Lagos ${lagosRange(h)}) ended`);
  await processHours([h], dayHours, h === dayHours[23]);
  updateLastReadings(h);
  await postOffers([h], dayHours);
  if (dishonest && !fakes.has(day) && (await postFakeOffer(h))) fakes.add(day);
  await battery?.dischargeStep(day, dayHours, h).catch((e) => log(`battery: discharge failed: ${(e as Error).message}`));
  await buyer.step(day, dayHours, h);
  await battery?.chargeStep(day, h).catch((e) => log(`battery: charge failed: ${(e as Error).message}`));
  await settleSold();
  if (battery) await settleSold(log, "battery");
  if (h === dayHours[23]) {
    await flushEns();
    log(`end of Lagos day ${day}`);
    await buyer.endDay(day, dayHours);
  }
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    // The current Lagos day so far (catch-up after a start or a pause), then the hour that just ended.
    const now = new Date();
    const last = hourLabel(new Date(now.getTime() - 3_600_000));
    const day = lagosDate(last);
    const due = lagosDayHours(day).filter((h) => h <= last && isComplete(h, now));
    for (const h of due) if (!(await alreadyDone(day, h))) await runHour(h);
  } catch (e) {
    log(`hour failed (retried next tick): ${(e as Error).stack ?? e}`);
  } finally {
    busy = false;
  }
}

/** Already handled by the buyer (its book has a final entry for the hour)? Keeps catch-up from repeating work. */
async function alreadyDone(day: string, h: string): Promise<boolean> {
  const f = path.join(ROOT, "state", `${cfg.network}-buyer.json`);
  if (!fs.existsSync(f)) return false;
  const b = JSON.parse(fs.readFileSync(f, "utf8")) as { days?: Record<string, { hours?: Record<string, { action?: string }> }> };
  const a = b.days?.[day]?.hours?.[h]?.action;
  return !!a && a !== "pending";
}

await tick();
// Then every hour at :RUN_AT_MINUTE (checked every minute so a sleeping laptop catches up on wake).
setInterval(() => {
  if (new Date().getUTCMinutes() >= RUN_AT_MINUTE) void tick();
}, 60_000);
process.on("exit", () => closeAll());
