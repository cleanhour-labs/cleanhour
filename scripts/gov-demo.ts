// pnpm gov:demo — the three governed paths on the real cleanhour.eth fleet (Sepolia):
//  1. ALLOWED:  Routine Account writes agent-endpoint[web] on dc-lagos; executes at once.
//  2. REJECTED: Routine Account tries payment-preference (setData) on issuer; reverts on chain (red on Etherscan).
//  3. HELD:     Sensitive Account requests hedera-account on issuer (re-asserting the current value); held for
//               1 day. `pnpm gov:approve` then has the second wallet approve it at once.
import { fullName, govWallet, loadEns, loadGov, readText, recordCalls, routineWrite, saveGov, sensitiveRequest, ENDPOINT_KEY } from "@cleanhour/ens";
import { closeAll } from "@cleanhour/hedera";

const log = (s: string) => console.log(s);
const ENDPOINT = process.env.WEB_URL ?? "https://cleanhour.kingizie.tech";
try {
  const gov = loadGov();
  const ens = loadEns("main");
  if (!gov.routine.address || !gov.sensitive.address) throw new Error("run pnpm gov:setup first");
  const links = (gov.links ??= {});
  const dc = fullName(ens, "dc-lagos");
  const issuer = fullName(ens, "issuer");

  log(`1. ALLOWED  routine ${gov.routine.address}: ${dc} ${ENDPOINT_KEY} = ${ENDPOINT}`);
  const a = await routineWrite(gov, "dc-lagos", [recordCalls.setText(dc, ENDPOINT_KEY, ENDPOINT)], "routine setText (executes now)", log);
  links["allowed: routine setText agent-endpoint[web]"] = `https://sepolia.etherscan.io/tx/${a.hash}`;
  log(`   read back via resolve(): ${await readText(ens.subnames["dc-lagos"]!.resolver!, dc, ENDPOINT_KEY)}`);

  log(`2. REJECTED routine tries ${issuer} payment-preference (setData): not in its policy`);
  const r = await routineWrite(gov, "issuer", [recordCalls.setData(issuer, "payment-preference", "0x00")], "routine setData (policy revert)", log, { expectRevert: true });
  links["rejected: routine setData payment-preference"] = `https://sepolia.etherscan.io/tx/${r.hash}`;

  log(`3. HELD     sensitive ${gov.sensitive.address}: ${issuer} hedera-account (re-asserted)`);
  const current = await readText(ens.subnames.issuer!.resolver!, issuer, "hedera-account");
  const txId = await sensitiveRequest(gov, "issuer", [recordCalls.setText(issuer, "hedera-account", current)], ["hedera-account"], "sensitive request (time-locked)", log);
  links["held: sensitive request hedera-account"] = gov.pending!.at(-1)!.requestTx;
  saveGov(gov);
  log(`   now: pnpm gov:approve ${txId}   (second wallet ${govWallet("APPROVER").address})`);
} finally {
  closeAll();
}
