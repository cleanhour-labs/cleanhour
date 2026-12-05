// Local, gitignored state: public ids only. Keys live in .env.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg } from "./config.ts";

export type AgentRole = "issuer" | "seller" | "buyer" | "treasury" | "facilitator" | "battery"; // facilitator = our x402 fee payer
export type AuditOwner = "issuer" | "seller" | "buyer" | "battery";

export interface State {
  accounts: Partial<Record<AgentRole | "vault", string>>;
  usdToken?: string;
  collection?: string;
  topics: { meter: Record<string, string>; audit: Partial<Record<AuditOwner, string>>; market?: string };
  associated: Record<string, string[]>;
  treasurySeedTx?: string;
  sellerSeedTx?: string;
  batterySeedTx?: string;
  /** The wallet (e.g. HashPack) whose key is the vault's second key: it approves large buys. */
  approver?: string;
  /** Earlier vaults, newest last (kept so old schedules still resolve). */
  previousVaults?: string[];
}

export interface LedgerEntry {
  serial: number; // -1 while pending
  status: "pending" | "minted" | "delivered";
  seq?: number; // meter topic sequence number the certificate is based on
  mintTx?: string;
  deliverTx?: string;
}
export type Ledger = Record<string, LedgerEntry>; // key "plant:hour"

const dir = path.join(ROOT, "state");
const stateFile = path.join(dir, `${cfg.network}.json`);
export const ledgerFile = path.join(dir, `${cfg.network}-issuer-ledger.json`);

function readJson<T>(file: string): T | null {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : null;
}
function writeJson(file: string, value: unknown) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function loadState(): State {
  return readJson<State>(stateFile) ?? { accounts: {}, topics: { meter: {}, audit: {} }, associated: {} };
}
export function saveState(s: State) {
  writeJson(stateFile, s);
}

export function loadLedger(): Ledger | null {
  return readJson<Ledger>(ledgerFile);
}
export function saveLedger(l: Ledger) {
  writeJson(ledgerFile, l);
}

/** Append NAME=value to .env if NAME is not set yet. Never prints the value. */
export function persistEnv(name: string, value: string) {
  if (process.env[name]) return;
  const file = path.join(ROOT, ".env");
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (new RegExp(`^${name}=`, "m").test(existing)) throw new Error(`${name} is in .env but not loaded`);
  fs.appendFileSync(file, `${existing.endsWith("\n") || existing === "" ? "" : "\n"}${name}=${value}\n`);
  process.env[name] = value;
}
