// pnpm ens:setup: idempotent ENSv2 setup on Sepolia (name, subnames, resolvers, records, meter-key grants).
import { closeAll } from "@cleanhour/hedera";
import { setupAll, why } from "@cleanhour/ens";

try {
  await setupAll();
} catch (e) {
  console.error(`ens setup failed: ${why(e)}`);
  process.exitCode = 1;
} finally {
  closeAll();
}
