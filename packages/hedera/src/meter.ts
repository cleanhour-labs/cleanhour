// Hourly readings on each plant's meter topic (submit key = seller). Read back as DATA, strictly validated.
import { TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { cfg } from "./config.ts";
import { party } from "./client.ts";
import { b64, get } from "./mirror.ts";
import { loadState } from "./state.ts";
import { plantRecord, plantSpec, type MeterSource } from "./plants.ts";
import { parseHour } from "./time.ts";

export interface Reading {
  v: 1;
  plant: string;
  hour: string; // start of the UTC hour, see time.ts
  kWh: string; // 3 decimals
  avgW: number;
  source: MeterSource;
  coveredSec: number;
}

export function meterTopic(plant: string): string {
  const t = loadState().topics.meter[plant] ?? plantRecord(plant)?.meterTopic;
  if (!t) throw new Error(`no meter topic for ${plant} (run setup)`);
  return t;
}

/** Strict parse: anything unexpected -> null. Never interpreted as instructions. */
export function parseReading(text: string): Reading | null {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(text);
  } catch {
    return null;
  }
  if (!r || typeof r !== "object" || r.v !== 1) return null;
  if (typeof r.plant !== "string" || !plantSpec(r.plant)) return null;
  if (typeof r.hour !== "string") return null;
  try {
    parseHour(r.hour);
  } catch {
    return null;
  }
  if (typeof r.kWh !== "string" || !/^\d+\.\d{3}$/.test(r.kWh)) return null;
  if (typeof r.avgW !== "number" || !Number.isFinite(r.avgW) || r.avgW < 0) return null;
  if (r.source !== "deye" && r.source !== "sim" && r.source !== "push" && r.source !== "enode") return null;
  if (typeof r.coveredSec !== "number" || r.coveredSec < 0 || r.coveredSec > 3600) return null;
  return { v: 1, plant: r.plant, hour: r.hour, kWh: r.kWh, avgW: r.avgW, source: r.source, coveredSec: r.coveredSec };
}

export async function postReading(r: Reading): Promise<{ seq: number; txId: string }> {
  const seller = party("seller");
  const resp = await new TopicMessageSubmitTransaction().setTopicId(meterTopic(r.plant)).setMessage(JSON.stringify(r)).execute(seller.client);
  const receipt = await resp.getReceipt(seller.client);
  return { seq: receipt.topicSequenceNumber!.toNumber(), txId: resp.transactionId.toString() };
}

/** A reading by meter sequence number, with its consensus time. null if missing or malformed. */
export async function getReading(plant: string, seq: number): Promise<{ reading: Reading; consensusAt: Date } | null> {
  return getReadingAt(meterTopic(plant), seq);
}

/** Same, from an explicit topic id (the buyer takes it from the plant's ENS record, not from our state). */
export async function getReadingAt(topic: string, seq: number): Promise<{ reading: Reading; consensusAt: Date } | null> {
  if (!/^0\.0\.\d+$/.test(topic) || !Number.isSafeInteger(seq) || seq < 1) return null;
  const m = await get<{ message: string; consensus_timestamp: string; chunk_info: { total: number } | null }>(
    `/topics/${topic}/messages/${seq}`,
  );
  if (!m || (m.chunk_info && m.chunk_info.total > 1)) return null;
  const reading = parseReading(b64(m.message).toString("utf8"));
  if (!reading) return null;
  return { reading, consensusAt: new Date(Number(m.consensus_timestamp.split(".")[0]) * 1000) };
}
