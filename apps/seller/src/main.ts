// Seller agent CLI: one service for all plants.
//   pnpm seller --replay 2026-12-03 [--dishonest]     a Lagos calendar day, complete hours only
//   pnpm seller --live [--dishonest]                   each hour at :10, the previous hour
import { cfg, closeAll, hourLabel, isComplete, lagosDayHours } from "@cleanhour/hedera";
import { processHours, setDishonest, summary } from "./issuing.ts";
import { updateLastReadings } from "./ens.ts";

const args = process.argv.slice(2);
const dishonest = args.includes("--dishonest");
const replayDate = args[args.indexOf("--replay") + 1];
const live = args.includes("--live");
if (!live && (!args.includes("--replay") || !replayDate)) {
  console.error("usage: pnpm seller --replay YYYY-MM-DD [--dishonest] | --live [--dishonest]");
  process.exit(1);
}
setDishonest(dishonest);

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
      updateLastReadings(h); // meter keys update ENS last-reading in the background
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
