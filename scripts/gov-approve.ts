// pnpm gov:approve [txId ...] — the second wallet approves held Sensitive requests (all pending when no id given).
// The approval is a signed meta-transaction; the broadcaster submits it and the held write executes at once.
import { approveHeld, fullName, loadEns, loadGov, readData, readText, saveGov } from "@cleanhour/ens";
import { closeAll } from "@cleanhour/hedera";

const log = (s: string) => console.log(s);
try {
  const gov = loadGov();
  const ids = process.argv.slice(2).filter((x) => /^\d+$/.test(x));
  const todo = (gov.pending ?? []).filter((p) => !ids.length || ids.includes(p.txId));
  if (!todo.length) log("nothing held");
  const ens = loadEns("main");
  for (const p of todo) {
    log(`held tx ${p.txId}: ${p.sub} ${p.keys.join(", ")} (requested ${p.at})`);
    const hash = await approveHeld(gov, p.txId, log);
    (gov.links ??= {})[`approved by second wallet: tx ${p.txId} (${p.sub} ${p.keys.join(", ")})`] = `https://sepolia.etherscan.io/tx/${hash}`;
    saveGov(gov);
    const name = fullName(ens, p.sub);
    for (const k of p.keys) {
      const v = k.includes("[") || k === "payment-preference" ? await readData(ens.subnames[p.sub as "issuer"]!.resolver!, name, k) : await readText(ens.subnames[p.sub as "issuer"]!.resolver!, name, k);
      log(`   ${name} ${k} = ${String(v).slice(0, 90)}`);
    }
  }
} finally {
  closeAll();
}
