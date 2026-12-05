import { plantSpec } from "./plants.ts";
import { Hbar, NftId, TokenId, TokenMintTransaction, TransferTransaction } from "@hiero-ledger/sdk";

/** Cap per certificate for a mint (measured ~0.4 HBAR each at Dec 2026 prices; 2x headroom). */
const MINT_MAX_FEE_HBAR_PER_NFT = 1;
import { cfg, hts, link } from "./config.ts";
import { collection, party, type Party } from "./client.ts";
import { allNfts, nft } from "./mirror.ts";
import { audit } from "./audit.ts";
import { loadLedger, loadState, saveLedger, type Ledger, type LedgerEntry } from "./state.ts";
import { isComplete, parseHour } from "./time.ts";
import { kwhToWh } from "./money.ts";

export const MAX_METADATA_BYTES = 100;
const PLANT = /^[a-z0-9-]{1,32}$/;
const KWH = /^\d+\.\d{3}$/;

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

/** Split an hour's kWh into certificates of at most `maxKwh` (last one smaller). Exact, in Wh. */
export function chunkKwh(kWh: string, maxKwh = cfg.certChunkKwh): string[] {
  let left = kwhToWh(kWh);
  const max = BigInt(maxKwh) * 1000n;
  const out: string[] = [];
  while (left > 0n) {
    const wh = left > max ? max : left;
    out.push(`${wh / 1000n}.${(wh % 1000n).toString().padStart(3, "0")}`);
    left -= wh;
  }
  return out;
}

/** "<plant>:<hour>:<kWh>kWh:<seq>.<n>" (n = chunk index), validated and <= 100 bytes. Throws before any network call. */
export function certificateMetadata(plant: string, hour: string, kWh: string, seq: number, n = 0): string {
  if (!PLANT.test(plant)) throw new Error(`bad plant id "${plant}"`);
  parseHour(hour);
  if (!KWH.test(kWh)) throw new Error(`kWh must have exactly 3 decimals, got "${kWh}"`);
  if (kwhToWh(kWh) <= 0n) throw new Error("kWh must be > 0");
  if (!Number.isSafeInteger(seq) || seq < 0) throw new Error(`bad seq ${seq}`);
  if (!Number.isSafeInteger(n) || n < 0 || n > 999) throw new Error(`bad chunk index ${n}`);
  const s = `${plant}:${hour}:${kWh}kWh:${seq}.${n}`;
  const len = byteLength(s);
  if (len > MAX_METADATA_BYTES) throw new Error(`metadata is ${len} bytes, max ${MAX_METADATA_BYTES}`);
  return s;
}

/** Parses both forms: ".n" (chunked) and the older single-certificate form (n = 0). */
export function parseMetadata(s: string): { plant: string; hour: string; kWh: string; seq: number; n: number } | null {
  const m = /^([a-z0-9-]{1,32}):(\d{4}-\d{2}-\d{2}T\d{2}Z):(\d+\.\d{3})kWh:(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  return m ? { plant: m[1], hour: m[2], kWh: m[3], seq: Number(m[4]), n: Number(m[5] ?? 0) } : null;
}

export const ledgerKey = (plant: string, hour: string, n: number) => `${plant}:${hour}:${n}`;
const hourPrefix = (plant: string, hour: string) => `${plant}:${hour}:`;

/** Issuer ledger (key plant:hour:n), rebuilt from the mirror (all serials, burned ones included) if the file is missing. */
export async function ledger(): Promise<Ledger> {
  const l = loadLedger();
  if (l) return l;
  const rebuilt: Ledger = {};
  for (const c of await mirrorCertificates()) rebuilt[ledgerKey(c.plant, c.hour, c.n)] = c.entry;
  saveLedger(rebuilt);
  return rebuilt;
}

async function mirrorCertificates() {
  const issuer = loadState().accounts.issuer;
  const out: { plant: string; hour: string; n: number; entry: LedgerEntry }[] = [];
  for (const nft of await allNfts(collection())) {
    const m = parseMetadata(nft.metadata);
    if (m) out.push({ plant: m.plant, hour: m.hour, n: m.n, entry: { serial: nft.serial, seq: m.seq, status: nft.owner === issuer ? "minted" : "delivered" } });
  }
  return out;
}

/** All ledger entries of one plant-hour, by chunk index. */
export function hourEntries(l: Ledger, plant: string, hour: string): Map<number, LedgerEntry> {
  const out = new Map<number, LedgerEntry>();
  for (const [k, e] of Object.entries(l)) if (k.startsWith(hourPrefix(plant, hour))) out.set(Number(k.slice(hourPrefix(plant, hour).length)), e);
  return out;
}

export class IssueRefused extends Error {}

/** True if another plant-hour of this plant already used this meter sequence number. */
export function seqUsed(l: Ledger, plant: string, hour: string, seq: number): boolean {
  return Object.entries(l).some(([k, e]) => k.startsWith(`${plant}:`) && !k.startsWith(hourPrefix(plant, hour)) && e.seq === seq);
}

export interface MintResult {
  serials: number[];
  duplicate: boolean; // every chunk was already delivered
  mintTxs: string[];
}

/**
 * Mint the certificates (chunks of <= certChunkKwh) for a completed plant-hour and deliver them to the seller.
 * Keyed (plant, hour, n): the chunks are fixed by the reading, so their total can never exceed it, and a
 * re-run mints only missing chunks. `pending` entries are written BEFORE each mint; a re-run that finds
 * them checks the mirror for those chunks first. HTS limits: <= 10 per mint, <= 10 NFTs per transfer.
 */
export async function mintCertificate(plant: string, hour: string, kWh: string, seq: number, now = new Date(), to?: Party): Promise<MintResult> {
  if (!plantSpec(plant) && !cfg.storage[plant]) throw new IssueRefused(`unknown plant "${plant}"`);
  const chunks = chunkKwh(kWh);
  const metas = chunks.map((c, n) => certificateMetadata(plant, hour, c, seq, n));
  if (!isComplete(hour, now)) throw new IssueRefused(`hour ${hour} is not complete yet`);

  const l = await ledger();
  if (seqUsed(l, plant, hour, seq)) throw new IssueRefused(`meter seq ${seq} already used for another ${plant} hour`);
  let have = hourEntries(l, plant, hour);
  for (const e of have.values()) if (e.seq !== seq) throw new IssueRefused(`hour already certified from meter seq ${e.seq}`);
  if (have.size === chunks.length && [...have.values()].every((e) => e.status === "delivered"))
    return { serials: [...have.entries()].sort(([a], [b]) => a - b).map(([, e]) => e.serial), duplicate: true, mintTxs: [] };

  if ([...have.values()].some((e) => e.status === "pending")) {
    const found = (await mirrorCertificates()).filter((c) => c.plant === plant && c.hour === hour);
    for (const [n, e] of have) if (e.status === "pending") delete l[ledgerKey(plant, hour, n)];
    for (const c of found) l[ledgerKey(plant, hour, c.n)] = c.entry;
    saveLedger(l);
    have = hourEntries(l, plant, hour);
  }

  const issuer = party("issuer");
  const seller = to ?? party("seller"); // storage certificates go to the battery
  const col = collection();
  const topic = loadState().topics.audit.issuer!;
  const mintTxs: string[] = [];
  const missing = chunks.map((_, n) => n).filter((n) => !have.has(n));
  for (let i = 0; i < missing.length; i += hts.maxMintPerTx) {
    const batch = missing.slice(i, i + hts.maxMintPerTx);
    for (const n of batch) l[ledgerKey(plant, hour, n)] = { serial: -1, status: "pending", seq };
    saveLedger(l);
    const resp = await new TokenMintTransaction()
      .setTokenId(col)
      .setMetadata(batch.map((n) => new TextEncoder().encode(metas[n])))
      .setMaxTransactionFee(new Hbar(MINT_MAX_FEE_HBAR_PER_NFT * batch.length)) // the mint fee is per NFT: 10 at once is ~4 HBAR
      .execute(issuer.client);
    const receipt = await resp.getReceipt(issuer.client);
    const tx = resp.transactionId.toString();
    mintTxs.push(tx);
    batch.forEach((n, j) => (l[ledgerKey(plant, hour, n)] = { serial: receipt.serials[j].toNumber(), status: "minted", seq, mintTx: tx }));
    saveLedger(l);
    await audit(topic, issuer, "issuer", "mint", `mint:${plant}:${hour}:${batch[0]}-${batch.at(-1)}`, {
      plant, hour, kWh, seq, chunks: batch.map((n) => ({ n, kWh: chunks[n], serial: l[ledgerKey(plant, hour, n)].serial })), tx,
    });
  }

  // A delivery may have landed even though the client timed out: ask the mirror who holds each minted serial.
  for (const n of chunks.map((_, k) => k).filter((k) => l[ledgerKey(plant, hour, k)].status === "minted")) {
    const e = l[ledgerKey(plant, hour, n)];
    const held = await nft(col, e.serial);
    if (held?.owner === seller.id.toString()) l[ledgerKey(plant, hour, n)] = { ...e, status: "delivered" };
  }
  saveLedger(l);
  const toDeliver = chunks.map((_, n) => n).filter((n) => l[ledgerKey(plant, hour, n)].status === "minted");
  for (let i = 0; i < toDeliver.length; i += hts.maxNftTransfersPerTx) {
    const batch = toDeliver.slice(i, i + hts.maxNftTransfersPerTx);
    let t = new TransferTransaction();
    for (const n of batch) t = t.addNftTransfer(new NftId(TokenId.fromString(col), l[ledgerKey(plant, hour, n)].serial), issuer.id, seller.id);
    const resp = await t.execute(issuer.client);
    await resp.getReceipt(issuer.client);
    const tx = resp.transactionId.toString();
    for (const n of batch) l[ledgerKey(plant, hour, n)] = { ...l[ledgerKey(plant, hour, n)], status: "delivered", deliverTx: tx };
    saveLedger(l);
    await audit(topic, issuer, "issuer", "deliver", `deliver:${plant}:${hour}:${batch[0]}-${batch.at(-1)}`, {
      serials: batch.map((n) => l[ledgerKey(plant, hour, n)].serial), to: seller.id.toString(), tx,
    });
  }
  return { serials: chunks.map((_, n) => l[ledgerKey(plant, hour, n)].serial), duplicate: false, mintTxs };
}

/** Latest completed hour (going back from now) with no certificate yet for this plant. */
export async function nextFreeHour(plant: string, now = new Date(), maxBack = 2000): Promise<string> {
  const l = await ledger();
  const base = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  for (let i = 1; i <= maxBack; i++) {
    const h = `${new Date(base - i * 3_600_000).toISOString().slice(0, 13)}Z`;
    if (!Object.keys(l).some((k) => k.startsWith(hourPrefix(plant, h)))) return h;
  }
  throw new Error(`no free hour for ${plant} in the last ${maxBack} h`);
}

export const certLink = (serial: number) => link.token(collection(), serial);
