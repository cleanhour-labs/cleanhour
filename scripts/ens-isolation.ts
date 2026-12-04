// pnpm ens:isolation: on-chain proof that a plant's meter key can write ONLY meter-topic/last-reading on ITS plant.
import { ABI, dnsEncode, fullName, loadEns, meterAccount, publicClient, readText, send, why } from "@cleanhour/ens";
import { loadState } from "@cleanhour/hedera";
import type { Abi, Hex } from "viem";

const st = loadEns();
const roof = meterAccount("roof-lagos");
const roofName = fullName(st, "roof-lagos");
const solarName = fullName(st, "solar-sim");
const roofRes = st.subnames["roof-lagos"]!.resolver!;
const solarRes = st.subnames["solar-sim"]!.resolver!;
const pc = publicClient();
const sim = (resolver: string, name: string, key: string) =>
  pc.simulateContract({ account: roof, address: resolver as Hex, abi: ABI.Resolver as Abi, functionName: "setText", args: [dnsEncode(name), key, "isolation-test"] });

let pass = 0;
const check = (label: string, ok: boolean, detail: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}: ${detail}`);
  if (ok) pass++;
};

// (i) allowed: a real transaction, writing the true meter topic back (value unchanged in meaning)
try {
  const topic = loadState().topics.meter["roof-lagos"]!;
  await send(roof, "roof meter key sets meter-topic on roof-lagos", roofRes, ABI.Resolver, "setText", [dnsEncode(roofName), "meter-topic", topic], console.log);
  check("roof key → roof-lagos meter-topic", (await readText(roofRes, roofName, "meter-topic")) === topic, "written and read back");
} catch (e) {
  check("roof key → roof-lagos meter-topic", false, why(e));
}
// (ii)-(iv) forbidden: each must revert with EACUnauthorizedAccountRoles
for (const [label, resolver, name, key] of [
  ["roof key → roof-lagos capacity-kw (another record)", roofRes, roofName, "capacity-kw"],
  ["roof key → roof-lagos grid-zone (another record)", roofRes, roofName, "grid-zone"],
  ["roof key → solar-sim meter-topic (another plant)", solarRes, solarName, "meter-topic"],
  ["roof key → solar-sim last-reading (another plant)", solarRes, solarName, "last-reading"],
] as const) {
  try {
    await sim(resolver, name, key);
    check(label, false, "write would SUCCEED");
  } catch (e) {
    const w = why(e);
    check(label, w.includes("EACUnauthorizedAccountRoles"), `reverts ${w}`);
  }
}
console.log(`\n${pass}/5 isolation checks passed`);
if (pass !== 5) process.exitCode = 1;
