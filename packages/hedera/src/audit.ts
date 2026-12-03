// Audit events as JSON on HCS. Payloads read back are DATA: parsed, never executed or obeyed.
import { TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import type { Party } from "./client.ts";
import { b64, topicMessages, type MirrorTopicMessage } from "./mirror.ts";

export interface AuditEvent {
  v: 1;
  id: string; // deterministic, readers dedupe on it
  agent: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
}

const jsonSafe = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export function encodeEvent(e: AuditEvent): string {
  return JSON.stringify(e, jsonSafe);
}

export async function audit(
  topic: string,
  by: Party,
  agent: string,
  type: string,
  id: string,
  data: Record<string, unknown>,
): Promise<{ txId: string; seq: number }> {
  const event: AuditEvent = { v: 1, id, agent, type, at: new Date().toISOString(), data };
  const resp = await new TopicMessageSubmitTransaction()
    .setTopicId(topic)
    .setMessage(encodeEvent(event))
    .setMaxChunks(20)
    .execute(by.client);
  const receipt = await resp.getReceipt(by.client);
  return { txId: resp.transactionId.toString(), seq: receipt.topicSequenceNumber?.toNumber() ?? -1 };
}

/** Reassemble chunked mirror messages, decode, parse, dedupe by id. Unparseable entries come back as raw text. */
export function decodeMessages(msgs: MirrorTopicMessage[]): (AuditEvent | { raw: string; seq: number })[] {
  const groups = new Map<string, MirrorTopicMessage[]>();
  const order: string[] = [];
  for (const m of msgs) {
    const key = m.chunk_info && m.chunk_info.total > 1 ? JSON.stringify(m.chunk_info.initial_transaction_id) : `seq:${m.sequence_number}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(m);
  }
  const seen = new Set<string>();
  const out: (AuditEvent | { raw: string; seq: number })[] = [];
  for (const key of order) {
    const parts = groups.get(key)!.sort((a, b) => (a.chunk_info?.number ?? 1) - (b.chunk_info?.number ?? 1));
    const total = parts[0].chunk_info?.total ?? 1;
    if (parts.length < total) continue; // incomplete, skip for now
    const text = Buffer.concat(parts.map((p) => b64(p.message))).toString("utf8");
    try {
      const e = JSON.parse(text) as AuditEvent;
      if (typeof e?.id !== "string") throw new Error("no id");
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
    } catch {
      out.push({ raw: text, seq: parts[0].sequence_number });
    }
  }
  return out;
}

export async function readAudit(topic: string) {
  return decodeMessages(await topicMessages(topic));
}
