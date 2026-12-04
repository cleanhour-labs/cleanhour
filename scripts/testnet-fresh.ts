// pnpm testnet:fresh: make any day replayable again on TESTNET (a replayed day can't be re-run: its certificates
// are sold and burned). Archives the books (moved, never deleted), clears the collection and the meter/market
// topics from state, runs setup (fresh collection + topics, top-ups) and re-syncs ENS (meter-topic, market-topic).
// Accounts, keys, the USD token and the audit topics are kept. Restart `pnpm issuer` afterwards.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg, closeAll, loadState, saveState, setup } from "@cleanhour/hedera";
import { setupAll, why } from "@cleanhour/ens";

if (cfg.network !== "testnet") {
  console.error(`testnet:fresh only runs on testnet (NETWORK=${cfg.network})`);
  process.exit(1);
}
const dir = path.join(ROOT, "state");
const archive = path.join(dir, `archive-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`);
fs.mkdirSync(archive, { recursive: true });
fs.copyFileSync(path.join(dir, `${cfg.network}.json`), path.join(archive, `${cfg.network}.json`));
for (const f of ["issuer-ledger", "seller", "seller-market", "buyer", "battery", "battery-market", "storage-battery-sim"].map((s) => `${cfg.network}-${s}.json`)) {
  if (fs.existsSync(path.join(dir, f))) fs.renameSync(path.join(dir, f), path.join(archive, f));
}
console.log(`archived books to ${path.relative(ROOT, archive)}`);

const st = loadState();
delete st.collection;
st.topics.meter = {};
delete st.topics.market;
saveState(st);

try {
  await setup();
  const after = loadState();
  if (!after.collection || Object.keys(after.topics.meter).length !== Object.keys(cfg.plants).length || !after.topics.market)
    throw new Error("setup did not create the collection and every topic");
  await setupAll();
  console.log(`\nfresh testnet: collection ${after.collection}, meter ${JSON.stringify(after.topics.meter)}, market ${after.topics.market}`);
  console.log("restart the issuer (pnpm issuer), then pnpm replay <day> --minutes 20 --dishonest");
} catch (e) {
  console.error(`testnet:fresh failed: ${why(e)}`);
  process.exitCode = 1;
} finally {
  closeAll();
}
