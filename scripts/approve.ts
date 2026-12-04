// Human cosign for a pending large buy: pnpm approve-buy <scheduleId>
import { approve, closeAll, keyFor, link, scheduleStatus } from "@cleanhour/hedera";

const id = process.argv[2];
if (!id || !/^\d+\.\d+\.\d+$/.test(id)) {
  console.error("usage: pnpm approve-buy <scheduleId>");
  process.exit(1);
}
try {
  console.log("before:", await scheduleStatus(id));
  const tx = await approve(id, keyFor("human"));
  console.log(tx ? `signed ${link.tx(tx)}` : "nothing to sign (already signed or executed)");
  console.log("after:", await scheduleStatus(id), link.schedule(id));
} finally {
  closeAll();
}
