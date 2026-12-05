// Post to / read from the market topic. Reads are incremental (by sequence number) and sender-checked.
import { TopicMessageSubmitTransaction, TransactionReceiptQuery } from "@hiero-ledger/sdk";
import { currentAgent, envKeyFor, loadState, mirror, type Party } from "@cleanhour/hedera";

type MirrorTopicMessage = mirror.MirrorTopicMessage;
const b64 = mirror.b64;
import { parseMarket, roleOf, type MarketMsg, type Parties, type Sender } from "./messages.ts";

export function marketTopic(): string {
  const t = loadState().topics.market;
  if (!t) throw new Error("no market topic (run pnpm setup)");
  return t;
}

export async function postMarket(by: Party, msg: MarketMsg): Promise<{ seq: number; txId: string }> {
  const tx = new TopicMessageSubmitTransaction().setTopicId(marketTopic()).setMessage(JSON.stringify(msg)).setMaxChunks(8).freezeWith(by.client);
  // A signed-up agent pays for (and is identified by) its own message; the fleet's buyer key co-signs only as the
  // market topic's submit key (the topic has no admin key, so its submit key cannot change).
  const a = currentAgent();
  if (a) await tx.sign(envKeyFor(a.role === "seller" ? "seller" : "buyer"));
  try {
    const resp = await tx.execute(by.client);
    const r = await resp.getReceipt(by.client);
    return { seq: r.topicSequenceNumber?.toNumber() ?? -1, txId: resp.transactionId.toString() };
  } catch (e) {
    // The SDK retried after a transient error and the first attempt had already landed: read its receipt.
    if (!String((e as Error).message).includes("DUPLICATE_TRANSACTION") || !tx.transactionId) throw e;
    const r = await new TransactionReceiptQuery().setTransactionId(tx.transactionId).execute(by.client);
    return { seq: r.topicSequenceNumber?.toNumber() ?? -1, txId: tx.transactionId.toString() };
  }
}

export interface Received {
  seq: number;
  at: string; // consensus timestamp
  msg: MarketMsg;
  from: Sender; // the agent whose account paid for the message (not a claimed field)
}

/** Group chunks, keep the first chunk's payer and the last chunk's sequence number. Pure. */
export function assemble(msgs: MirrorTopicMessage[]): { seq: number; at: string; payer?: string; text: string }[] {
  return assembleWithRest(msgs).done;
}

const chunkKey = (m: MirrorTopicMessage) =>
  m.chunk_info && m.chunk_info.total > 1 ? JSON.stringify(m.chunk_info.initial_transaction_id) : `seq:${m.sequence_number}`;

/** As assemble, plus the chunks of messages that are not complete yet. */
export function assembleWithRest(msgs: MirrorTopicMessage[]) {
  const groups = new Map<string, MirrorTopicMessage[]>();
  for (const m of msgs) groups.set(chunkKey(m), [...(groups.get(chunkKey(m)) ?? []), m]);
  const out: { seq: number; at: string; payer?: string; text: string }[] = [];
  const rest: MirrorTopicMessage[] = [];
  for (const parts of groups.values()) {
    parts.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1));
    if (parts.length < (parts[0].chunk_info?.total ?? 1)) {
      rest.push(...parts); // incomplete: keep for the next poll
      continue;
    }
    const last = parts[parts.length - 1];
    out.push({ seq: last.sequence_number, at: last.consensus_timestamp, payer: parts[0].payer_account_id, text: Buffer.concat(parts.map((p) => b64(p.message))).toString("utf8") });
  }
  return { done: out.sort((a, b) => a.seq - b.seq), rest };
}

/** Incremental reader: each poll fetches only new messages. Invalid or wrong-sender messages are counted and dropped. */
export class MarketReader {
  private after = 0;
  private pending: MirrorTopicMessage[] = []; // chunks of a message not yet complete
  readonly all: Received[] = [];
  dropped = 0;
  constructor(private parties: Parties) {}
  /** New agents signed up: messages read from now on accept them as senders. */
  setParties(p: Parties) {
    this.parties = p;
  }

  async poll(): Promise<Received[]> {
    const fresh = await mirror.topicMessagesAfter(marketTopic(), this.after, 10);
    if (!fresh.length) return [];
    this.after = fresh[fresh.length - 1].sequence_number;
    const { done: assembled, rest } = assembleWithRest([...this.pending, ...fresh]);
    this.pending = rest;
    const out: Received[] = [];
    for (const a of assembled) {
      const msg = parseMarket(a.text, a.payer, this.parties);
      if (!msg) {
        this.dropped++;
        continue;
      }
      out.push({ seq: a.seq, at: a.at, msg, from: roleOf(a.payer, this.parties)! });
    }
    this.all.push(...out);
    return out;
  }

  /** Poll until `pick` finds a message, up to `seconds`. */
  async waitFor<T>(pick: (r: Received) => T | undefined, seconds: number): Promise<T | undefined> {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      for (const r of this.all) {
        const hit = pick(r);
        if (hit !== undefined) return hit;
      }
      if (Date.now() > end) return undefined;
      await new Promise((r) => setTimeout(r, 2000));
      await this.poll();
    }
  }
}
