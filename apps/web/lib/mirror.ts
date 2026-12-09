// Read-only Hedera mirror node access for the interface: public data, no keys, no writes.
// Every request has a timeout, retries on 429 and 5xx, and is cached by Next for 30 seconds.
import type { RawMsg } from "./live.ts";
import { mirrorFor, type Net } from "./network.ts";
const TOPIC = /^0\.0\.\d{1,12}$/;

interface MirrorPage {
  messages: {
    sequence_number: number;
    consensus_timestamp: string;
    message: string;
    payer_account_id?: string;
    chunk_info: { initial_transaction_id: { account_id?: string; transaction_valid_start?: string; nonce?: number }; number: number; total: number } | null;
  }[];
  links: { next: string | null };
}

async function get<T>(net: Net, pathAndQuery: string): Promise<T | null> {
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    try {
      const r = await fetch(mirrorFor(net) + pathAndQuery, { signal: AbortSignal.timeout(10_000), next: { revalidate: 30 } } as RequestInit);
      if (r.status === 404) return null;
      if (r.ok) return (await r.json()) as T;
      last = `HTTP ${r.status}`;
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(`mirror node unreachable (${last})`);
}

/** Every message on a topic with consensus time at or after `sinceSec`, oldest first. */
export async function topicSince(net: Net, topic: string, sinceSec: number, maxPages = 40): Promise<RawMsg[]> {
  if (!TOPIC.test(topic)) throw new Error(`bad topic id ${topic}`);
  const out: RawMsg[] = [];
  let next: string | null = `/api/v1/topics/${topic}/messages?limit=100&order=asc&timestamp=gte:${Math.floor(sinceSec)}`;
  for (let i = 0; next && i < maxPages; i++) {
    const page: MirrorPage | null = await get<MirrorPage>(net, next);
    if (!page) break;
    for (const m of page.messages) {
      const c = m.chunk_info;
      out.push({
        seq: m.sequence_number,
        consensus: m.consensus_timestamp,
        payer: m.payer_account_id ?? c?.initial_transaction_id?.account_id,
        message: m.message,
        chunk: c && c.total > 1 ? { id: JSON.stringify(c.initial_transaction_id), number: c.number, total: c.total } : undefined,
      });
    }
    next = page.links.next && page.links.next.startsWith("/api/v1/") ? page.links.next : null;
  }
  return out;
}

/** When a token was created, in seconds; null when unknown. */
export async function tokenCreatedSec(net: Net, token: string): Promise<number | null> {
  if (!TOPIC.test(token)) return null;
  const t = await get<{ created_timestamp?: string }>(net, `/api/v1/tokens/${token}`);
  const s = Number(t?.created_timestamp?.split(".")[0]);
  return Number.isFinite(s) && s > 0 ? s : null;
}

/** One certificate as the ledger has it now: its holder, and whether it was burned. Null when unknown. */
export async function nftNow(net: Net, collection: string, serial: number): Promise<{ owner: string; deleted: boolean } | null> {
  if (!TOPIC.test(collection) || !Number.isInteger(serial) || serial < 1) return null;
  const n = await get<{ account_id?: string | null; deleted?: boolean }>(net, `/api/v1/tokens/${collection}/nfts/${serial}`);
  if (!n) return null;
  return { owner: typeof n.account_id === "string" && TOPIC.test(n.account_id) ? n.account_id : "", deleted: n.deleted === true };
}

/** A certificate straight from the ledger (for plants the dashboard's feed doesn't cover): its metadata
 * "<plant>:<hour>:<kWh>kWh:<meterSeq>.<chunk>" parsed strictly, and when it was minted. */
export async function nftCertificate(net: Net, collection: string, serial: number) {
  if (!TOPIC.test(collection) || !Number.isInteger(serial) || serial < 1) return null;
  const n = await get<{ metadata?: string; created_timestamp?: string; deleted?: boolean; account_id?: string | null }>(net, `/api/v1/tokens/${collection}/nfts/${serial}`);
  if (!n?.metadata) return null;
  const md = Buffer.from(n.metadata, "base64").toString("utf8");
  const m = /^([a-z0-9-]{1,32}):(\d{4}-\d{2}-\d{2}T\d{2}Z):(\d{1,7}\.\d{3})kWh:(\d{1,12})(?:\.\d+)?$/.exec(md);
  if (!m) return null;
  const [s, ns = "0"] = String(n.created_timestamp ?? "0").split(".");
  return {
    serial,
    plant: m[1],
    hour: m[2],
    kWh: Number(m[3]),
    meterSeq: Number(m[4]),
    readAt: new Date(Number(s) * 1000 + Math.floor(Number(ns.padEnd(9, "0").slice(0, 9)) / 1e6)).toISOString(),
    mintTx: "",
  };
}

const ACCOUNT = /^0\.0\.\d{1,12}$/;
/** An account's HBAR balance, or null if the mirror has no such account. */
export async function hbarBalance(net: Net, account: string): Promise<number | null> {
  if (!ACCOUNT.test(account)) throw new Error(`bad account id ${account}`);
  const r = await get<{ balance?: { balance?: number } }>(net, `/api/v1/accounts/${account}`);
  return r?.balance?.balance == null ? null : r.balance.balance / 1e8;
}

/** Below this an owner-funded agent may miss hours: ~1-2 HBAR a day of fees. */
export const LOW_HBAR = 1;
