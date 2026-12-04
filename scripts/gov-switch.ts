// NETWORK=mainnet pnpm gov:switch [--dry-run] — point the agent fleet's ENS records at the current NETWORK, governed:
//   routine text  -> Routine Account (executes now)
//   sensitive text (hedera-account, uaid, usd-token) + every data record (payment-preference, ENSIP-28) ->
//                    Sensitive Account (held 1 day; `pnpm gov:approve` = your second wallet approves now)
//   meter-topic   -> that plant's meter key (unchanged by governance)
import { SUBNAMES, ensureMeterKeys, revokeTestnetMeterKeys, classifyText, diffRecords, desiredRecords, fullName, loadEns, loadGov, meterAccount, readData, readText, recordCalls, routineWrite, send, sensitiveRequest, ABI, dnsEncode } from "@cleanhour/ens";
import { cfg, closeAll } from "@cleanhour/hedera";
import type { Hex } from "viem";

const log = (s: string) => console.log(s);
const dry = process.argv.includes("--dry-run");
try {
  const gov = loadGov();
  const ens = loadEns("main");
  if (!gov.routine.address || !gov.sensitive.address) throw new Error("run pnpm gov:setup first");
  if (cfg.network !== "mainnet") throw new Error("the main names carry Hedera mainnet records: run with NETWORK=mainnet (testnet uses *.test names, pnpm ens:setup)");
  log(`${dry ? "DRY RUN: " : ""}governed switch of ${fullName(ens)} records to hedera ${cfg.network}`);
  if (!dry) {
    log("meter keys: mainnet keys in, testnet keys out");
    await ensureMeterKeys(ens, log);
    await revokeTestnetMeterKeys(log);
  }
  for (const sub of SUBNAMES) {
    const name = fullName(ens, sub);
    const resolver = ens.subnames[sub]!.resolver!;
    const want = await desiredRecords(sub, name);
    const cur = { text: {} as Record<string, string>, data: {} as Record<string, Hex> };
    for (const k of Object.keys(want.text)) cur.text[k] = await readText(resolver, name, k);
    for (const k of Object.keys(want.data)) cur.data[k] = await readData(resolver, name, k);
    const d = diffRecords(want, cur, Math.floor(Date.now() / 1000));
    const routine = d.text.filter(([k]) => classifyText(k) === "routine");
    const meter = d.text.filter(([k]) => classifyText(k) === "meter");
    const sensitive = d.text.filter(([k]) => classifyText(k) === "sensitive");
    const label = (xs: [string, unknown][]) => xs.map(([k]) => (k.includes("][") ? "ENSIP-28 record" : k)).join(", ") || "none";
    log(`${name}\n  routine:   ${label(routine)}\n  sensitive: ${label([...sensitive, ...d.data])}\n  meter key: ${label(meter)}`);
    if (dry) continue;
    if (routine.length) await routineWrite(gov, sub, routine.map(([k, v]) => recordCalls.setText(name, k, v)), `routine: ${routine.length} records`, log);
    for (const [k, v] of meter) await send(meterAccount(sub), `${sub} meter key: ${k}`, resolver, ABI.Resolver, "setText", [dnsEncode(name), k, v], log);
    const calls = [...sensitive.map(([k, v]) => recordCalls.setText(name, k, v)), ...d.data.map(([k, v]) => recordCalls.setData(name, k, v as Hex))];
    if (calls.length) await sensitiveRequest(gov, sub, calls, [...sensitive.map(([k]) => k), ...d.data.map(([k]) => k)], `sensitive: request ${calls.length} records`, log);
  }
  if (!dry && gov.pending?.length) log(`\nheld for your second wallet: ${gov.pending.map((p) => p.txId).join(", ")}  ->  pnpm gov:approve`);
} finally {
  closeAll();
}
