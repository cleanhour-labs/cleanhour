// Human cosign for a pending large buy: pnpm approve-buy <scheduleId>
// Never signs blind: the schedule must be one the buyer agent recorded, and its contents must be exactly that
// purchase (these certificates to the buyer, paid from the vault to the seller, at the recorded price).
import fs from "node:fs";
import path from "node:path";
import { OfferMismatch, ROOT, approve, cfg, closeAll, fromUnits, keyFor, link, loadState, scheduleStatus, verifyScheduledSale } from "@cleanhour/hedera";

const id = process.argv[2];
if (!id || !/^\d+\.\d+\.\d+$/.test(id)) {
  console.error("usage: pnpm approve-buy <scheduleId>");
  process.exit(1);
}
try {
  const bookFile = path.join(ROOT, "state", `${cfg.network}-buyer.json`);
  const book = fs.existsSync(bookFile)
    ? (JSON.parse(fs.readFileSync(bookFile, "utf8")) as { buys: Record<string, { hour: string; serials: number[]; kWh: number; priceUnits: string; scheduleId?: string; status: string; groups?: { seller: string; serials: number[]; priceUnits: string }[] }> })
    : { buys: {} };
  type G = { seller: string; serials: number[]; priceUnits: string };
  const found = Object.entries(book.buys).find(([, b]) => b.scheduleId === id);
  if (!found) throw new OfferMismatch(`schedule ${id} is not a purchase the buyer agent recorded: not signing`);
  const [bundle, b] = found;
  const st = loadState();
  if (st.approver) throw new OfferMismatch(`large buys now need the wallet ${st.approver}: approve on the website (Controls), not with the .env key`);
  const status = await scheduleStatus(id);
  if (status.executed) {
    console.log(`already executed at ${status.executed}: nothing to sign ${link.schedule(id)}`);
  } else {
    const groups = (b.groups as G[] | undefined)?.map((g) => ({ seller: g.seller, serials: g.serials, priceUnits: BigInt(g.priceUnits) })) ?? [{ seller: st.accounts.seller!, serials: b.serials, priceUnits: BigInt(b.priceUnits) }];
    await verifyScheduledSale(id, { groups, buyer: st.accounts.buyer!, priceUnits: BigInt(b.priceUnits), ref: bundle });
    const to = groups.map((g) => `${fromUnits(g.priceUnits)} → ${g.seller === st.accounts.battery ? "battery" : "seller"} ${g.seller} (${g.serials.length} cert(s))`).join("; ");
    console.log(`checked: ${b.serials.length} certificate(s), ${b.kWh} kWh for ${b.hour} → buyer ${st.accounts.buyer}; ${fromUnits(BigInt(b.priceUnits))} USD from the vault ${st.accounts.vault}: ${to}`);
    const tx = await approve(id, keyFor("human"));
    console.log(tx ? `signed ${link.tx(tx)}` : "nothing to sign (already signed)");
    console.log("after:", await scheduleStatus(id), link.schedule(id));
  }
} catch (e) {
  console.error(`not approved: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  closeAll();
}
