// pnpm live [--dishonest]: the whole market in REAL time. Every hour at :10 the hour that just ended goes through
// the same steps as a replay step (reading → certify → offers → buyer checks/buys/retires → ENS last-reading).
// At the Lagos day boundary the buyer closes the old day (coverage, explanation, retire held) and plans the new
// one. On start it catches up the finished hours of the current Lagos day (every step is idempotent).
// The issuer (pnpm issuer) must be running. Stop with Ctrl+C; restart any time.
import fs from "node:fs";
import path from "node:path";
import { MAX_AGENTS, ROOT, agentContext, cfg, closeAll, hourLabel, isComplete, issuerUrl, lagosDate, lagosDayHours, lagosRange, link, listAgents, loadState, withAgent, plantContext, plantSource, pushedReading, registeredPlants, type BuyerContext, type SellerContext } from "@cleanhour/hedera";
import { MarketReader, marketTopic, type Parties } from "@cleanhour/market";
import { meterBalanceCheck } from "@cleanhour/ens";
import { processHours, setDishonest } from "../apps/seller/src/issuing.ts";
import { handleAccepts, postFakeOffer, postOffers, settleSold } from "../apps/seller/src/market.ts";
import { flushEns, updateLastReadings } from "../apps/seller/src/ens.ts";
import { sellerBookFile } from "../apps/seller/src/book.ts";
import { Buyer, bookFile } from "../apps/buyer/src/agent.ts";
import { Battery } from "../apps/battery/src/agent.ts";
import { takeLock } from "./lock.ts";

const dishonest = process.argv.includes("--dishonest");
setDishonest(dishonest);
takeLock(`live${dishonest ? " --dishonest" : ""}`);

const st = loadState();
// One object shared by every reader: signed-up buyers are added to parties.buyer as they appear.
const parties: Parties & { buyer: string[]; seller: string[] } = { seller: [st.accounts.seller!], buyer: [st.accounts.buyer!], battery: st.accounts.battery };
const withBattery = process.argv.includes("--battery");
const budgetArg = process.argv.indexOf("--budget");
const budgetNGN = budgetArg >= 0 ? Number(process.argv[budgetArg + 1]) : cfg.dailyBudgetNGN;
if (!(budgetNGN > 0)) {
  console.error("--budget <NGN> must be a positive number");
  process.exit(1);
}
console.log(`RUN BUDGET: ₦${budgetNGN}${budgetNGN === cfg.dailyBudgetNGN ? " (default)" : ` (default ₦${cfg.dailyBudgetNGN})`}; battery ${withBattery ? "ON" : "off"}`);
const sellerReader = new MarketReader(parties);
// --seller-only: the fleet runs readings, certificates and offers but not its own buyer (dc-lagos); signed-up
// buyers and plants still run (they spend their owners' money, not ours).
const sellerOnly = process.argv.includes("--seller-only");
const buyer = sellerOnly ? null : new Buyer(new MarketReader(parties), console.log, { budgetNGN });
const doneHours = new Set<string>(); // seller-only: hours finished in this process (each step is idempotent on restart)
if (sellerOnly) console.log("SELLER ONLY: no buyer this run");
const battery = withBattery ? new Battery(new MarketReader(parties)) : null;
const batteryReader = new MarketReader(parties);

// Signed-up buyer agents (registry, testnet). Each runs inside its own agent context; one failing agent is logged
// and skipped, never stops the market or the others. An agent starts with the hour that ended just before it was
// created, so a new sign-up buys within a minute (that hour's certificates are still on offer).
const agents = new Map<string, { ctx: BuyerContext; buyer: Buyer; fromHour: string }>();
async function refreshAgents() {
  // A retired agent (no longer in the active list) stops at the next hour.
  const active = new Set(listAgents().map((r) => r.name));
  for (const name of [...agents.keys()]) if (!active.has(name)) {
    agents.delete(name);
    log(`agent ${name} retired: no longer trading`);
  }
  for (const r of listAgents().slice(0, MAX_AGENTS)) {
    if (agents.has(r.name)) continue;
    try {
      const ctx = agentContext(r);
      const b = await withAgent(ctx, async () => new Buyer(new MarketReader(parties), (s: string) => console.log(`[${r.name}] ${s}`)));
      const fromHour = hourLabel(new Date(Date.parse(r.createdAt) - 3_600_000));
      agents.set(r.name, { ctx, buyer: b, fromHour });
      if (!parties.buyer.includes(ctx.accounts.buyer)) parties.buyer.push(ctx.accounts.buyer);
      log(`agent ${r.name} joined: buyer ${ctx.accounts.buyer}, vault ${ctx.accounts.vault}, from ${fromHour}`);
    } catch (e) {
      log(`agent ${r.name} skipped: ${(e as Error).message}`);
    }
  }
}
const agentStarted = new Set<string>(); // name:day

// Signed-up plants: each runs as its own seller agent (its account, meter topic, books), before the buyers step,
// so its certificates are on offer when they decide. A plant joins with the hour that ended before it was created.
const plants = new Map<string, { ctx: SellerContext; reader: MarketReader; fromHour: string }>();
function refreshPlants() {
  for (const r of registeredPlants().filter((x) => x.status === "active").slice(0, 10)) {
    if (plants.has(r.name)) continue;
    try {
      const ctx = plantContext(r);
      plants.set(r.name, { ctx, reader: new MarketReader(parties), fromHour: hourLabel(new Date(Date.parse(r.createdAt) - 3_600_000)) });
      if (!parties.seller.includes(ctx.accounts.seller)) parties.seller.push(ctx.accounts.seller);
      log(`plant ${r.name} joined: seller ${ctx.accounts.seller}, meter ${r.meter.source}`);
    } catch (e) {
      log(`plant ${r.name} skipped: ${(e as Error).message}`);
    }
  }
}
async function runPlants(dayHours: string[], h: string) {
  for (const [name, p] of plants) {
    if (h < p.fromHour || (retryAfter.get(`plant:${name}`) ?? 0) > Date.now()) continue;
    try {
      await withAgent(p.ctx, async () => {
        await processHours([h], dayHours, h === dayHours[23]);
        updateLastReadings(h, (s) => console.log(`[${name}] ${s}`));
        await postOffers(dayHours.filter((x) => x <= h), dayHours, (s) => console.log(`[${name}] ${s}`)); // batched hours are minted later
        await settleSold((s) => console.log(`[${name}] ${s}`));
      });
    } catch (e) {
      retryAfter.set(`plant:${name}`, Date.now() + 10 * 60_000);
      log(`[${name}] plant hour ${h} failed (retried in 10 min): ${(e as Error).message}`);
    }
  }
}
const retryAfter = new Map<string, number>(); // name -> ms: a failing agent waits 10 min before its next try

/** Every signed-up agent's step for hour h (after dc-lagos). */
async function runAgents(day: string, dayHours: string[], h: string) {
  // All signed-up buyers act at the same moment on the same offers, so they genuinely compete: the seller sells
  // each certificate to the first accept on the market topic, and the loser logs it and tries its next-best.
  const due = [...agents].filter(([name, a]) => !(h < a.fromHour || agentDone(name, day, h) || (retryAfter.get(name) ?? 0) > Date.now()));
  await Promise.all(
    due.map(async ([name, a]) => {
      try {
        await withAgent(a.ctx, async () => {
          if (!agentStarted.has(`${name}:${day}`)) {
            await a.buyer.startDay(day, dayHours);
            agentStarted.add(`${name}:${day}`);
          }
          await a.buyer.step(day, dayHours, h);
          if (h === dayHours[23]) await a.buyer.endDay(day, dayHours);
        });
      } catch (e) {
        retryAfter.set(name, Date.now() + 10 * 60_000);
        log(`[${name}] hour ${h} failed (retried in 10 min): ${(e as Error).message}`);
      }
    }),
  );
}

function agentDone(name: string, day: string, h: string): boolean {
  return hourDone(bookFile(name), day, h);
}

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
    for (const [name, p] of plants)
      await withAgent(p.ctx, () => handleAccepts(p.reader, (s) => console.log(`[${name}] ${s}`))).catch((e) => log(`[${name}] accepts: ${(e as Error).message}`));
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
  await buyer?.startDay(day, lagosDayHours(day));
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
  await postOffers(dayHours.filter((x) => x <= h), dayHours); // every hour so far: a batched issuance mints earlier hours late
  await runPlants(dayHours, h);
  if (dishonest && !fakes.has(day) && (await postFakeOffer(h))) fakes.add(day);
  await battery?.dischargeStep(day, dayHours, h).catch((e) => log(`battery: discharge failed: ${(e as Error).message}`));
  if (!hourDone(path.join(ROOT, "state", `${cfg.network}-buyer.json`), day, h)) await buyer?.step(day, dayHours, h);
  await runAgents(day, dayHours, h);
  await battery?.chargeStep(day, h).catch((e) => log(`battery: charge failed: ${(e as Error).message}`));
  await settleSold();
  if (battery) await settleSold(log, "battery");
  if (h === dayHours[23]) {
    await flushEns();
    log(`end of Lagos day ${day}`);
    await buyer?.endDay(day, dayHours);
  }
  if (sellerOnly) doneHours.add(h);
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
    await refreshAgents();
    refreshPlants();
    for (const h of due) if (!(await alreadyDone(day, h))) await runHour(h);
  } catch (e) {
    log(`hour failed (retried next tick): ${(e as Error).stack ?? e}`);
  } finally {
    busy = false;
  }
}

/** Already handled by the buyer (its book has a final entry for the hour)? Keeps catch-up from repeating work. */
async function alreadyDone(day: string, h: string): Promise<boolean> {
  if (sellerOnly) {
    // No fleet buyer: the fleet part is done once the fleet seller's book has this hour's reading for every plant
    // it runs (survives a restart). Signed-up plants and buyers are checked below as usual.
    const f = sellerBookFile();
    const b = fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { readings?: Record<string, unknown> }) : {};
    const fleet = (process.env.CLEANHOUR_PLANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (!doneHours.has(h) && !(fleet.length ? fleet : Object.keys(cfg.plants)).every((p) => !!b.readings?.[`${p}:${h}`])) return false;
  } else if (!hourDone(path.join(ROOT, "state", `${cfg.network}-buyer.json`), day, h)) return false;
  if (![...plants].every(([name, p]) => h < p.fromHour || plantHourDone(name, h) || (retryAfter.get(`plant:${name}`) ?? 0) > Date.now())) return false;
  return [...agents].every(([name, a]) => h < a.fromHour || agentDone(name, day, h) || (retryAfter.get(name) ?? 0) > Date.now());
}

/** A plant's hour is done once its reading is posted (a push meter that sent nothing for it is not waited for). */
function plantHourDone(name: string, h: string): boolean {
  if (plantSource(name) === "push" && !pushedReading(name, h)) return true;
  const f = sellerBookFile(name);
  if (!fs.existsSync(f)) return false;
  const b = JSON.parse(fs.readFileSync(f, "utf8")) as { readings?: Record<string, unknown> };
  return !!b.readings?.[`${name}:${h}`];
}

function hourDone(file: string, day: string, h: string): boolean {
  if (!fs.existsSync(file)) return false;
  const b = JSON.parse(fs.readFileSync(file, "utf8")) as { days?: Record<string, { hours?: Record<string, { action?: string }> }> };
  const a = b.days?.[day]?.hours?.[h]?.action;
  return !!a && a !== "pending";
}

await tick();
// Then every hour at :RUN_AT_MINUTE (checked every minute so a sleeping laptop catches up on wake).
setInterval(() => {
  if (new Date().getUTCMinutes() >= RUN_AT_MINUTE) void tick();
}, 60_000);
process.on("exit", () => closeAll());
