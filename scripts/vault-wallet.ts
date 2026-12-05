// pnpm vault:wallet <walletAccount> [--dry-run]: make a wallet (HashPack) the approver of large buys.
// Creates a new 2-of-2 vault (buyer agent + the wallet's key), moves the USD across, records it on the buyer's audit topic.
import { closeAll, moveVaultToWallet } from "@cleanhour/hedera";

const wallet = process.argv[2];
if (!wallet || !/^0\.0\.\d{1,12}$/.test(wallet)) {
  console.error("usage: pnpm vault:wallet <0.0.walletAccount> [--dry-run]");
  process.exit(1);
}
try {
  await moveVaultToWallet(wallet, console.log, { dryRun: process.argv.includes("--dry-run") });
} catch (e) {
  console.error(`not moved: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  closeAll();
}
