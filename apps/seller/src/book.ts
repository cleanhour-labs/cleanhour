// The seller's own records (local, gitignored): readings posted and issuance outcomes, keyed "plant:hour".
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg } from "@cleanhour/hedera";

export interface BookReading {
  seq: number;
  kWh: string;
  avgW: number;
  coveredSec: number;
  tx: string;
}
export interface BookRequest {
  status: "requested" | "issued" | "duplicate" | "rejected" | "skipped";
  serials?: number[]; // one certificate per <= 100 kWh chunk, in chunk order
  reason?: string;
  paymentTx?: string;
}
export interface Book {
  readings: Record<string, BookReading>;
  requests: Record<string, BookRequest>;
}

const file = path.join(ROOT, "state", `${cfg.network}-seller.json`);
export const loadBook = (): Book => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { readings: {}, requests: {} });
export function saveBook(b: Book) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(b, null, 2)}\n`);
}
