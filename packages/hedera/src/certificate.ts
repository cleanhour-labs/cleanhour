import { NftId, TokenId, TokenMintTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { cfg, link } from "./config.ts";
import { collection, party } from "./client.ts";
import { allNfts } from "./mirror.ts";
import { audit } from "./audit.ts";
import { loadLedger, loadState, saveLedger, type Ledger, type LedgerEntry } from "./state.ts";
import { isComplete, parseHour } from "./time.ts";
import { kwhToWh } from "./money.ts";

export const MAX_METADATA_BYTES = 100;
const PLANT = /^[a-z0-9-]{1,32}$/;
const KWH = /^\d+\.\d{3}$/;

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

/** "<plant>:<hour>:<kWh>kWh:<seq>", validated and <= 100 bytes. Throws before any network call. */
export function certificateMetadata(plant: string, hour: string, kWh: string, seq: number): string {
  if (!PLANT.test(plant)) throw new Error(`bad plant id "${plant}"`);
  parseHour(hour);
  if (!KWH.test(kWh)) throw new Error(`kWh must have exactly 3 decimals, got "${kWh}"`);
  if (kwhToWh(kWh) <= 0n) throw new Error("kWh must be > 0");
  if (!Number.isSafeInteger(seq) || seq < 0) throw new Error(`bad seq ${seq}`);
  const s = `${plant}:${hour}:${kWh}kWh:${seq}`;
  const n = byteLength(s);
  if (n > MAX_METADATA_BYTES) throw new Error(`metadata is ${n} bytes, max ${MAX_METADATA_BYTES}`);
  return s;
}

export function parseMetadata(s: string): { plant: string; hour: string; kWh: string; seq: number } | null {
  const m = /^([a-z0-9-]{1,32}):(\d{4}-\d{2}-\d{2}T\d{2}Z):(\d+\.\d{3})kWh:(\d+)$/.exec(s);
  return m ? { plant: m[1], hour: m[2], kWh: m[3], seq: Number(m[4]) } : null;
}

/** Issuer ledger, rebuilt from the mirror (all serials, burned ones included) if the file is missing. */
export async function ledger(): Promise<Ledger> {
  const l = loadLedger();
  if (l) return l;
  const rebuilt: Ledger = {};
  for (const c of await mirrorCertificates()) rebuilt[`${c.plant}:${c.hour}`] = c.entry;
  saveLedger(rebuilt);
  return rebuilt;
}

async function mirrorCertificates() {
  const issuer = loadState().accounts.issuer;
  const out: { plant: string; hour: string; entry: LedgerEntry }[] = [];
  for (const n of await allNfts(collection())) {
    const m = parseMetadata(n.metadata);
    if (m) out.push({ plant: m.plant, hour: m.hour, entry: { serial: n.serial, seq: m.seq, status: n.owner === issuer ? "minted" : "delivered" } });
  }
  return out;
}

export class IssueRefused extends Error {}

/** True if another plant-hour of this plant already used this meter sequence number. */
export function seqUsed(l: Ledger, plant: string, hour: string, seq: number): boolean {
  return Object.entries(l).some(([k, e]) => k !== `${plant}:${hour}` && k.startsWith(`${plant}:`) && e.seq === seq);
}

export interface MintResult extends LedgerEntry {
  duplicate: boolean;
}

/**
 * Mint one certificate for a completed plant-hour and deliver it to the seller.
 * Same plant-hour twice = the original result. A `pending` entry (keyed on plant:hour) is written BEFORE
 * minting; a rerun that finds it checks the mirror for that plant-hour before minting again.
 */
export async function mintCertificate(plant: string, hour: string, kWh: string, seq: number, now = new Date()): Promise<MintResult> {
  if (!cfg.plants[plant]) throw new IssueRefused(`unknown plant "${plant}"`);
  const metadata = certificateMetadata(plant, hour, kWh, seq);
  if (!isComplete(hour, now)) throw new IssueRefused(`hour ${hour} is not complete yet`);

  const key = `${plant}:${hour}`;
  const l = await ledger();
  let entry: LedgerEntry | undefined = l[key];
  if (entry?.status === "delivered") return { ...entry, duplicate: true };
  if (seqUsed(l, plant, hour, seq)) throw new IssueRefused(`meter seq ${seq} already used for another ${plant} hour`);

  if (entry?.status === "pending") {
    const found = (await mirrorCertificates()).find((c) => c.plant === plant && c.hour === hour);
    entry = found?.entry;
    if (entry) {
      l[key] = entry;
      saveLedger(l);
      if (entry.status === "delivered") return { ...entry, duplicate: true };
    }
  }

  const issuer = party("issuer");
  const seller = party("seller");
  const col = collection();
  const topic = loadState().topics.audit.issuer!;
  if (!entry) {
    l[key] = { serial: -1, status: "pending", seq };
    saveLedger(l);
    const resp = await new TokenMintTransaction().setTokenId(col).setMetadata([new TextEncoder().encode(metadata)]).execute(issuer.client);
    const receipt = await resp.getReceipt(issuer.client);
    entry = { serial: receipt.serials[0].toNumber(), status: "minted", seq, mintTx: resp.transactionId.toString() };
    l[key] = entry;
    saveLedger(l);
    await audit(topic, issuer, "issuer", "mint", `mint:${key}`, { plant, hour, kWh, seq, serial: entry.serial, tx: entry.mintTx });
  }
  const resp = await new TransferTransaction()
    .addNftTransfer(new NftId(TokenId.fromString(col), entry.serial), issuer.id, seller.id)
    .execute(issuer.client);
  await resp.getReceipt(issuer.client);
  entry = { ...entry, status: "delivered", deliverTx: resp.transactionId.toString() };
  l[key] = entry;
  saveLedger(l);
  await audit(topic, issuer, "issuer", "deliver", `deliver:${key}`, { serial: entry.serial, to: seller.id.toString(), tx: entry.deliverTx });
  return { ...entry, duplicate: false };
}

/** Latest completed hour (going back from now) with no certificate yet for this plant. */
export async function nextFreeHour(plant: string, now = new Date(), maxBack = 2000): Promise<string> {
  const l = await ledger();
  const base = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  for (let i = 1; i <= maxBack; i++) {
    const h = `${new Date(base - i * 3_600_000).toISOString().slice(0, 13)}Z`;
    if (!l[`${plant}:${h}`]) return h;
  }
  throw new Error(`no free hour for ${plant} in the last ${maxBack} h`);
}

export const certLink = (serial: number) => link.token(collection(), serial);
