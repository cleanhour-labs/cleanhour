// pnpm ens:resolve [name]: a fresh process resolves every agent through the UniversalResolver only.
import { fullName, loadEns, resolveAgent, SUBNAMES, why } from "@cleanhour/ens";

const arg = process.argv[2];
const names = arg ? [arg] : SUBNAMES.map((s) => fullName(loadEns(), s));
let bad = 0;
for (const name of names) {
  try {
    const r = await resolveAgent(name);
    const ok = !!r.resolver && !!r.hederaAccount && r.linked?.consentValid === true && r.uaidValid;
    if (!ok) bad++;
    console.log(`\n${name}  ${ok ? "OK" : "INCOMPLETE"}  (resolver ${r.resolver})`);
    for (const [k, v] of Object.entries(r.text)) console.log(`  ${k.padEnd(20)} ${k === "agent-context" ? `${v.slice(0, 90)}…` : v}`);
    if (r.linked) console.log(`  ${"linked account".padEnd(20)} chain ${r.linked.chainId} ${r.linked.account} consent ${r.linked.consentValid ? `valid until ${new Date(r.linked.expiresAt * 1000).toISOString().slice(0, 10)}` : `INVALID (${r.linked.why})`}`);
    if (r.paymentPreference) console.log(`  ${"payment-preference".padEnd(20)} ${r.paymentPreference}`);
    console.log(`  ${"uaid recomputes".padEnd(20)} ${r.uaidValid}`);
  } catch (e) {
    bad++;
    console.log(`\n${name}  FAILED: ${why(e)}`);
  }
}
console.log(`\n${names.length - bad}/${names.length} agents resolve with valid consent and UAID`);
if (bad) process.exitCode = 1;
