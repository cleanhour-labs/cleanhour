// pnpm gov:setup — governed ENS admin for the agent fleet (Bloxchain on Sepolia). Idempotent: reads chain state
// first and sends only what is missing. The EOA keeps its admin roles throughout (break-glass).
import { ensureAccount, ensureEnsGrants, ensureGuard, ensureRbac, ensureWallets, govWallet, loadGov, officialFactory, verifyGovernance } from "@cleanhour/ens";
import { closeAll } from "@cleanhour/hedera";

const log = (s: string) => console.log(s);
try {
  const gov = loadGov();
  log("wallets (owner signs, broadcaster sends, approver = second wallet, recovery)");
  await ensureWallets(log);
  log(`  owner ${govWallet("OWNER").address}, broadcaster ${govWallet("BROADCASTER").address}, approver ${govWallet("APPROVER").address}, recovery ${govWallet("RECOVERY").address}`);
  log(`Accounts (official BasicFactory ${officialFactory()})`);
  for (const kind of ["routine", "sensitive"] as const) await ensureAccount(gov, kind, log);
  log(`  routine ${gov.routine.address}, sensitive ${gov.sensitive.address}`);
  log("guard: functions and resolver targets");
  for (const kind of ["routine", "sensitive"] as const) await ensureGuard(gov, kind, log);
  log("roles");
  for (const kind of ["routine", "sensitive"] as const) await ensureRbac(gov, kind, log);
  log("ENS grants (per-key setText; Sensitive also SET_DATA), from the name owner");
  await ensureEnsGrants(gov, log);
  log("verify");
  if (!(await verifyGovernance(gov, log))) process.exitCode = 1;
} finally {
  closeAll();
}
