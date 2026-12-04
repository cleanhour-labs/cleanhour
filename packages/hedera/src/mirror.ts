// Read-only mirror node access: timeout, retry with backoff, 5 req/s cap.
import { cfg } from "./config.ts";

const MIN_GAP_MS = 200;
let last = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function throttle() {
  const wait = last + MIN_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
}

/** GET a mirror path. Returns null on 404. Throws after 3 retries (callers refuse, never guess). */
export async function get<T>(pathOrNext: string): Promise<T | null> {
  const url = pathOrNext.startsWith("/api/v1") ? cfg.mirror.replace(/\/api\/v1$/, "") + pathOrNext : cfg.mirror + pathOrNext;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(500 * 2 ** (attempt - 1));
    await throttle();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (r.status === 404) return null;
      if (r.ok) return (await r.json()) as T;
      lastErr = new Error(`mirror ${r.status} ${url}`);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`mirror unreachable: ${url}: ${(lastErr as Error)?.message}`);
}

export const b64 = (s: string) => Buffer.from(s, "base64");

/** Poll `fn` until `ok` holds; max `tries` x 1 s. Returns the last value. */
export async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 10): Promise<T> {
  let v = await fn();
  for (let i = 1; i < tries && !ok(v); i++) {
    await sleep(1000);
    v = await fn();
  }
  return v;
}

export interface MirrorNft {
  account_id: string | null;
  deleted: boolean;
  serial_number: number;
  metadata: string; // base64
}

export async function nft(token: string, serial: number) {
  const n = await get<MirrorNft>(`/tokens/${token}/nfts/${serial}`);
  return n && { owner: n.account_id, deleted: n.deleted, metadata: b64(n.metadata).toString("utf8") };
}

export async function allNfts(token: string, maxPages = 50) {
  const out: { serial: number; owner: string | null; deleted: boolean; metadata: string }[] = [];
  let next: string | null = `/tokens/${token}/nfts?limit=100&order=asc`;
  for (let i = 0; next && i < maxPages; i++) {
    const page: { nfts: MirrorNft[]; links: { next: string | null } } | null = await get(next);
    if (!page) break;
    for (const n of page.nfts)
      out.push({ serial: n.serial_number, owner: n.account_id, deleted: n.deleted, metadata: b64(n.metadata).toString("utf8") });
    next = page.links.next;
  }
  return out;
}

export async function allowance(owner: string, spender: string, token: string) {
  const r = await get<{ allowances: { amount: number; amount_granted: number }[] }>(
    `/accounts/${owner}/allowances/tokens?spender.id=${spender}&token.id=${token}`,
  );
  const a = r?.allowances[0];
  return { remaining: BigInt(a?.amount ?? 0), granted: BigInt(a?.amount_granted ?? 0) };
}

export async function tokenBalance(account: string, token: string): Promise<bigint> {
  const r = await get<{ tokens: { balance: number }[] }>(`/accounts/${account}/tokens?token.id=${token}`);
  return BigInt(r?.tokens[0]?.balance ?? 0);
}

export interface MirrorTopicMessage {
  sequence_number: number;
  consensus_timestamp: string;
  message: string; // base64
  payer_account_id?: string; // who paid for the message: readers check it against the expected agent
  chunk_info: { initial_transaction_id: unknown; number: number; total: number } | null;
}

export async function topicMessages(topic: string, maxPages = 20): Promise<MirrorTopicMessage[]> {
  const out: MirrorTopicMessage[] = [];
  let next: string | null = `/topics/${topic}/messages?limit=100&order=asc`;
  for (let i = 0; next && i < maxPages; i++) {
    const page: { messages: MirrorTopicMessage[]; links: { next: string | null } } | null = await get(next);
    if (!page) break;
    out.push(...page.messages);
    next = page.links.next;
  }
  return out;
}

/** Messages with sequence number > `after`, oldest first (one page of up to 100 per call, up to `maxPages`). */
export async function topicMessagesAfter(topic: string, after: number, maxPages = 5): Promise<MirrorTopicMessage[]> {
  const out: MirrorTopicMessage[] = [];
  let next: string | null = `/topics/${topic}/messages?limit=100&order=asc&sequencenumber=gte:${after + 1}`; // the mirror rejects gt:0
  for (let i = 0; next && i < maxPages; i++) {
    const page: { messages: MirrorTopicMessage[]; links: { next: string | null } } | null = await get(next);
    if (!page) break;
    out.push(...page.messages);
    next = page.links.next;
  }
  return out;
}

export async function schedule(id: string) {
  return get<{ executed_timestamp: string | null; deleted: boolean; memo: string }>(`/schedules/${id}`);
}
