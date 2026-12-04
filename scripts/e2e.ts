// M1 end to end: mint, duplicate refused, over-budget refused (code + chain), sale, retire,
// large buy through the 2-of-2 vault with the human's signature, budget view, audit read-back.
import {
  BudgetError,
  approve,
  budgetView,
  certLink,
  cfg,
  closeAll,
  collection,
  formatKwh,
  fromUnits,
  keyFor,
  lagosRange,
  link,
  loadState,
  mintCertificate,
  mirror,
  needsApproval,
  nextFreeHour,
  offerSale,
  party,
  priceUnits,
  readAudit,
  retire,
  scheduleLargeBuy,
  scheduleStatus,
  sellerCosign,
  setBudget,
  setup,
  statusOf,
  topUpVault,
  usdToken,
  verifyOffer,
  acceptSale,
  submitSigned,
  type SaleTerms,
} from "@cleanhour/hedera";

// Test certificates live in a fixed past window so they can never overlap a real (replayed) day.
const TEST_WINDOW_END = new Date("2026-06-01T00:00:00Z");
const step = (s: string) => console.log(`\n== ${s}`);
const ok = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  console.log(`  ok  ${msg}`);
};

try {
  step(`setup (${cfg.network})`);
  const st = await setup((m) => console.log(`  ${m}`));
  const seller = party("seller").id.toString();
  const buyer = party("buyer").id.toString();
  const treasury = party("treasury").id.toString();
  console.log(`  issuer ${st.accounts.issuer}  seller ${seller}  buyer ${buyer}  treasury ${treasury}  vault ${st.accounts.vault}`);
  console.log(`  collection ${link.token(collection())}  USD ${usdToken()}`);

  // 1. mint a roof hour
  step("mint roof-lagos hour");
  const hour = await nextFreeHour("roof-lagos", TEST_WINDOW_END);
  const kWh = "0.207";
  const seq = Number(hour.slice(0, 10).replaceAll("-", "")) * 100 + Number(hour.slice(11, 13)); // deterministic per hour
  const m1 = await mintCertificate("roof-lagos", hour, kWh, seq);
  const s1 = m1.serials[0];
  ok(!m1.duplicate && m1.serials.length === 1, `minted serial ${s1} for ${hour} (Lagos ${lagosRange(hour)})`);
  console.log(`  mint    ${link.tx(m1.mintTxs[0])}\n  cert    ${certLink(s1)}`);

  step("duplicate plant-hour");
  const dup = await mintCertificate("roof-lagos", hour, kWh, seq);
  ok(dup.duplicate && dup.serials[0] === s1, `refused before sending, returned the original serial ${dup.serials[0]}`);

  // 2. over budget
  const price = priceUnits(kWh, cfg.usdPerMWh);
  ok(!needsApproval(price), `roof hour price ${fromUnits(price)} USD is under the ${cfg.approvalThresholdUSD} threshold`);
  const terms = (ref: string): SaleTerms => ({ serials: [s1], seller, buyer, payer: treasury, priceUnits: price, ref });

  step("over budget: refused in code");
  const tight = fromUnits(price - 1n);
  console.log(`  budget set to ${tight}: ${link.tx(await setBudget(tight))}`);
  const o1 = `${hour}-roof-a`;
  try {
    await acceptSale(await offerSale(terms(o1)), terms(o1));
    ok(false, "sale should have been refused");
  } catch (e) {
    ok(e instanceof BudgetError, `refused by the pre-check (${(e as Error).message}), nothing sent, no fee`);
  }

  step("over budget: refused by the chain too");
  const o2 = `${hour}-roof-b`;
  const raw = verifyOffer(await offerSale(terms(o2)), terms(o2), { collection: collection(), usd: usdToken() });
  await raw.sign(party("buyer").key);
  try {
    await submitSigned(raw, party("buyer").client);
    ok(false, "chain should have refused");
  } catch (e) {
    ok(statusOf(e) === "AMOUNT_EXCEEDS_ALLOWANCE", `chain status ${statusOf(e)} ${link.tx(raw.transactionId!.toString())}`);
  }

  // 3. sale within budget
  step("spot sale (one atomic transfer, seller + buyer sign)");
  console.log(`  budget set to ${cfg.defaultBudgetUSD}: ${link.tx(await setBudget(cfg.defaultBudgetUSD))}`);
  const o3 = `${hour}-roof`;
  const saleTx = await acceptSale(await offerSale(terms(o3)), terms(o3));
  console.log(`  sale ${link.tx(saleTx)}`);
  const owned = await mirror.waitFor(() => mirror.nft(collection(), s1), (n) => n?.owner === buyer);
  ok(owned?.owner === buyer, `certificate ${s1} now held by the buyer`);

  // 4. retire
  step("retire (return with claim memo, then burn)");
  const r1 = await retire(s1, `dc-lagos ${hour}`);
  console.log(`  return ${link.tx(r1.returnTx!)}\n  burn   ${link.tx(r1.burnTx!)}`);
  const gone = await mirror.nft(collection(), s1);
  ok(gone?.deleted === true, `certificate ${s1} burned (mirror deleted=true)`);

  // 5. large buy through the vault
  step("large buy: sim farm hour, needs the human");
  const simHour = await nextFreeHour("solar-sim", TEST_WINDOW_END);
  const simKwh = formatKwh(cfg.plants["solar-sim"].capacityKw * 0.75);
  const simSeq = Number(simHour.slice(0, 10).replaceAll("-", "")) * 100 + Number(simHour.slice(11, 13));
  const m2 = await mintCertificate("solar-sim", simHour, simKwh, simSeq);
  ok(m2.serials.length === Math.ceil(Number(simKwh) / cfg.certChunkKwh), `minted ${m2.serials.length} certificates of <= ${cfg.certChunkKwh} kWh for ${simKwh} kWh in ${simHour}`);
  const bigSerials = m2.serials.slice(0, 4); // one hour's purchase: 4 x 100 kWh in one atomic transfer
  const bigPrice = priceUnits("400.000", cfg.usdPerMWh);
  ok(needsApproval(bigPrice), `price ${fromUnits(bigPrice)} USD is above the ${cfg.approvalThresholdUSD} threshold`);
  const fundTx = await topUpVault(bigPrice);
  console.log(fundTx ? `  vault funded by treasury ${link.tx(fundTx)}` : "  vault already holds enough");
  const big = { serials: bigSerials, seller, buyer, priceUnits: bigPrice, ref: `${simHour}-solar` };
  const sched = await scheduleLargeBuy(big);
  console.log(`  schedule ${sched.scheduleId} ${link.schedule(sched.scheduleId)}${sched.txId ? ` ${link.tx(sched.txId)}` : ""}`);
  const again = await scheduleLargeBuy(big).catch((e) => ({ err: statusOf(e) ?? (e as Error).message }));
  ok("scheduleId" in again && again.scheduleId === sched.scheduleId && again.existing, "same offer again returns the existing schedule");
  const cosign = await sellerCosign(sched.scheduleId);
  console.log(`  seller cosigned ${cosign ? link.tx(cosign) : "(already)"}`);
  const pending = await scheduleStatus(sched.scheduleId);
  ok(pending.executed === null, "still pending: agent + seller signatures are not enough");
  const stillSeller = await mirror.waitFor(() => mirror.nft(collection(), bigSerials[0]), (n) => n?.owner === seller, 3);
  ok(stillSeller?.owner === seller, "certificate has not moved");
  const human = await approve(sched.scheduleId, keyFor("human"));
  console.log(`  human signed ${human ? link.tx(human) : "(already)"}`);
  const done = await scheduleStatus(sched.scheduleId);
  ok(done.executed !== null, `executed at ${done.executed}`);
  for (const sn of bigSerials) {
    const toBuyer = await mirror.waitFor(() => mirror.nft(collection(), sn), (n) => n?.owner === buyer);
    ok(toBuyer?.owner === buyer, `certificate ${sn} delivered to the buyer, paid from the vault`);
  }
  const r2 = await retire(bigSerials[0], `dc-lagos ${simHour}`);
  console.log(`  retired one: return ${link.tx(r2.returnTx!)} burn ${link.tx(r2.burnTx!)}`);

  // 6. budget + audit
  step("budget view (allowance + vault)");
  console.log(" ", await budgetView());

  step("audit read-back");
  for (const owner of ["issuer", "seller", "buyer"] as const) {
    const topic = loadState().topics.audit[owner]!;
    const events = await mirror.waitFor(() => readAudit(topic), (e) => e.length > 0);
    console.log(`  ${owner}: ${events.length} events ${link.topic(topic)}`);
  }
  console.log("\nE2E PASSED");
} catch (e) {
  console.error(`\nE2E FAILED: ${(e as Error).stack ?? e}`);
  process.exitCode = 1;
} finally {
  closeAll();
}
