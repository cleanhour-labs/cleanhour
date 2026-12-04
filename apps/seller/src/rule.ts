// Seller's issuance rule (documented in the README):
// queue = completed hours with real output (avg >= 50 W) not yet sent, oldest first.
// - send the first <= 6 when their value >= 3 x fee, or when 6 are waiting;
// - at the end of the Lagos day, send what is left if it is worth >= fee, otherwise skip it and log why.
export type Decision = { action: "send"; count: number; why: string } | { action: "wait"; why: string } | { action: "skip"; why: string };

export function decide(values: bigint[], fee: bigint, endOfDay: boolean, maxBatch = 6, multiple = 3n): Decision {
  if (!values.length) return { action: "wait", why: "nothing queued" };
  const batch = values.slice(0, maxBatch);
  const worth = batch.reduce((a, b) => a + b, 0n);
  if (worth >= multiple * fee) return { action: "send", count: batch.length, why: `worth ${worth} >= ${multiple} x fee ${fee}` };
  if (batch.length >= maxBatch) return { action: "send", count: batch.length, why: `${maxBatch} hours waiting` };
  if (!endOfDay) return { action: "wait", why: `worth ${worth} < ${multiple} x fee ${fee}, batching` };
  if (worth >= fee) return { action: "send", count: batch.length, why: `end of day, worth ${worth} >= fee ${fee}` };
  return { action: "skip", why: `end of day, worth ${worth} < fee ${fee}` };
}
