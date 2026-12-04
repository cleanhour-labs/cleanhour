// pnpm retire-held: retire every certificate the buyer still holds (also runs at the end of every replay).
import { closeAll, loadState } from "@cleanhour/hedera";
import { MarketReader } from "@cleanhour/market";
import { Buyer } from "../apps/buyer/src/agent.ts";

const st = loadState();
try {
  const n = await new Buyer(new MarketReader({ seller: st.accounts.seller!, buyer: st.accounts.buyer!, battery: st.accounts.battery })).retireHeld();
  console.log(`retired ${n} certificate(s)`);
} catch (e) {
  console.error(`retire-held failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  closeAll();
}
