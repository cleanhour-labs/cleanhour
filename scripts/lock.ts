// One market process at a time (live or replay): they share the seller and buyer books.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg } from "@cleanhour/hedera";

const file = path.join(ROOT, "state", `${cfg.network}-agents.lock`);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Take the lock or exit with who holds it. Released on exit. */
export function takeLock(what: string) {
  if (fs.existsSync(file)) {
    const held = JSON.parse(fs.readFileSync(file, "utf8")) as { pid: number; what: string; at: string };
    if (held.pid !== process.pid && alive(held.pid)) {
      console.error(`another market process is running: ${held.what} (pid ${held.pid}, since ${held.at}). Stop it first.`);
      process.exit(1);
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, what, at: new Date().toISOString() }));
  const release = () => {
    try {
      const held = JSON.parse(fs.readFileSync(file, "utf8")) as { pid: number };
      if (held.pid === process.pid) fs.unlinkSync(file);
    } catch {
      /* already gone */
    }
  };
  process.on("exit", release);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(130));
}
