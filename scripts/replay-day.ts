// Market replay: one Lagos day on a simulated clock, every on-chain action real.
//   pnpm replay 2026-12-03 [--minutes 12] [--dishonest]
// Step h (the hour h has just ended): seller posts readings/issues (M2, idempotent) and offers for h;
// buyer pays for the supply feed and buys over the market topic. The seller answers accepts in the
// background, through the market topic only. The issuer (pnpm issuer) must be running.
import { cfg, closeAll, issuerUrl, isComplete, lagosDayHours, lagosRange, link, loadState } from "@cleanhour/hedera";
import { MarketReader, marketTopic } from "@cleanhour/market";
import { processHours, setDishonest } from "../apps/seller/src/issuing.ts";
import { handleAccepts, postFakeOffer, postOffers, settleSold } from "../apps/seller/src/market.ts";
import { Buyer } from "../apps/buyer/src/agent.ts";
import { Battery } from "../apps/battery/src/agent.ts";
import { flushEns, updateLastReadings } from "../apps/seller/src/ens.ts";
import { meterBalanceCheck } from "@cleanhour/ens";
import { takeLock } from "./lock.ts";

const args = process.argv.slice(2);
const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const minutes = Number(args[args.indexOf("--minutes") + 1] ?? 12) || 12;
if (!day) {
  console.error("usage: pnpm replay YYYY-MM-DD [--minutes 12] [--dishonest]");
  process.exit(1);
}
const dishonest = args.includes("--dishonest");
takeLock(`replay ${day}`);
setDishonest(dishonest);
let fakePosted = false;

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
const hours = lagosDayHours(day).filter((h) => isComplete(h));
const stepMs = (minutes * 60_000) / 24;

const health = await fetch(`${issuerUrl}/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null);
if (!health?.ok) {
  console.error(`issuer not reachable at ${issuerUrl}: start it with pnpm issuer`);
  process.exit(1);
}
// Each plant's meter key writes last-reading once per step: refuse to start if any key can't afford the day.
const short = await meterBalanceCheck(hours.length).catch((e) => [`meter balance check failed: ${(e as Error).message}`]);
if (short.length) {
  console.error(`ENS pre-flight failed, not starting:\n  ${short.join("\n  ")}\n  fund the meter keys (pnpm ens:setup tops them up to 0.01 ETH)`);
  process.exit(1);
}
console.log(`market replay: Lagos day ${day} on ${cfg.network}, ${hours.length} hours, ~${minutes} min; issuer facilitator ${health.facilitator}`);
console.log(`market topic ${link.topic(marketTopic())}`);

// Seller and buyer each read the market topic on their own; the seller answers accepts in the background.
const sellerReader = new MarketReader(parties);
const buyer = new Buyer(new MarketReader(parties), console.log, { budgetNGN });
const battery = withBattery ? new Battery(new MarketReader(parties)) : null;
const batteryReader = new MarketReader(parties);
let sellerBusy = false;
const sellerLoop = setInterval(async () => {
  if (sellerBusy) return;
  sellerBusy = true;
  try {
    await handleAccepts(sellerReader);
    if (battery) await handleAccepts(batteryReader, console.log, "battery"); // the battery sells its storage certificates
  } catch (e) {
    console.log(`    seller loop: ${(e as Error).message}`);
  } finally {
    sellerBusy = false;
  }
}, 2000);

try {
  console.log("\nstart of day");
  await buyer.startDay(day, lagosDayHours(day));
  await battery?.startDay(day, lagosDayHours(day)).catch((e) => console.log(`battery: plan failed: ${(e as Error).message}`));
  for (const [i, h] of hours.entries()) {
    const t0 = Date.now();
    // Every step is idempotent: a transient network error (e.g. testnet gRPC deadlines) retries the step.
    for (let attempt = 1; ; attempt++) {
      try {
    console.log(`\n[${i + 1}/${hours.length}] ${h} (Lagos ${lagosRange(h)}) ended`);
    await processHours([h], lagosDayHours(day), i === 23); // M2: readings + issuance (idempotent)
    updateLastReadings(h); // meter keys → ENS last-reading, in the background
    await postOffers([h], lagosDayHours(day));
    // The dishonest seller's beat: once, at the first night hour with wind certificates on sale.
    if (dishonest && !fakePosted && (await postFakeOffer(h))) fakePosted = true;
    await battery?.dischargeStep(day, lagosDayHours(day), h).catch((e) => console.log(`    battery: discharge failed (retried next step): ${(e as Error).message}`)); // storage on offer before the buyer decides
    await buyer.step(day, lagosDayHours(day), h);
    await battery?.chargeStep(day, h).catch((e) => console.log(`    battery: charge failed: ${(e as Error).message}`)); // the buyer gets first pick of midday supply
    await settleSold();
    if (battery) await settleSold(console.log, "battery");
        break;
      } catch (e) {
        if (attempt >= 3) throw e;
        console.log(`  step ${h} failed (${(e as Error).message.slice(0, 120)}), retrying in ${20 * attempt}s (attempt ${attempt + 1}/3)`);
        await new Promise((r) => setTimeout(r, 20_000 * attempt));
      }
    }
    const wait = stepMs - (Date.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  await flushEns();
  console.log("\nend of day");
  await buyer.endDay(day, lagosDayHours(day));
  console.log(`\nbuyer audit ${link.topic(st.topics.audit.buyer!)}`);
  console.log(`seller audit ${link.topic(st.topics.audit.seller!)}`);
  console.log(`market ${link.topic(marketTopic())} (${sellerReader.dropped} invalid or wrong-sender messages ignored)`);
} catch (e) {
  console.error(`replay failed: ${(e as Error).stack ?? e}`);
  process.exitCode = 1;
} finally {
  clearInterval(sellerLoop);
  closeAll();
}
