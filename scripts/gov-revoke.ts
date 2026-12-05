// pnpm gov:revoke [--dry-run] — after governance is verified, remove the name owner's (EOA's) direct SET_TEXT and
// SET_DATA on the six main resolvers. The EOA keeps its admin roles as the break-glass key. Idempotent.
import { loadGov, revokeEoaWrites, saveGov, verifyEoaRevoked, verifyGovernance } from "@cleanhour/ens";
import { closeAll } from "@cleanhour/hedera";

const log = (s: string) => console.log(s);
const dryRun = process.argv.includes("--dry-run");
try {
  const gov = loadGov();
  log("governance first (the Accounts must work before the EOA steps back)");
  if (!(await verifyGovernance(gov, log))) throw new Error("governance does not verify: not revoking");
  log(dryRun ? "revoke (dry run)" : "revoke");
  await revokeEoaWrites(gov, log, { dryRun });
  saveGov(gov);
  if (!dryRun) {
    log("check");
    if (!(await verifyEoaRevoked(log))) process.exitCode = 1;
    if (!(await verifyGovernance(gov, log))) process.exitCode = 1;
  }
} finally {
  closeAll();
}
