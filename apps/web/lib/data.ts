// The one data seam. Pages call getData() and never know where the numbers came from.
// Testnet, with ids read from the agents' ENS names (see lib/ids.ts); labelled sample data when
// CLEANHOUR_SOURCE=sample. If testnet cannot be read, the screens show sample data and say why.
import { cache } from "react";
import { connection } from "next/server";
import { loadIds } from "./ids.ts";
import { buildLive, readSince } from "./live.ts";
import { tokenCreatedSec, topicSince } from "./mirror.ts";
import { buildSample } from "./sample.ts";
import type { DataSet, Ids } from "./types.ts";

async function readTestnet(ids: Ids): Promise<DataSet> {
  const now = new Date();
  const since = readSince(now);
  const meterPlants = Object.keys(ids.meter);
  // Audit topics outlive a testnet reset, but serials restart with each new collection: read audit
  // entries only from the current collection's creation, so an old run's serial never joins a new one.
  const auditSince = Math.max(since, (await tokenCreatedSec(ids.collection)) ?? 0);
  const [buyer, issuer, seller, market, ...meters] = await Promise.all([
    topicSince(ids.audit.buyer, auditSince),
    topicSince(ids.audit.issuer, auditSince),
    topicSince(ids.audit.seller, auditSince),
    topicSince(ids.market, since),
    ...meterPlants.map((p) => topicSince(ids.meter[p], since)),
  ]);
  return buildLive({ ids, now, audit: { buyer, issuer, seller }, market, meter: Object.fromEntries(meterPlants.map((p, i) => [p, meters[i]])) });
}

// ENS records change rarely: resolve them at most every 10 minutes per server instance.
let idsCache: { at: number; value: Awaited<ReturnType<typeof loadIds>> } | null = null;
async function cachedIds() {
  if (idsCache && Date.now() - idsCache.at < 600_000 && idsCache.value.ids) return idsCache.value;
  const value = await loadIds();
  idsCache = { at: Date.now(), value };
  return value;
}

export const getData = cache(async (): Promise<DataSet> => {
  // Decide per request, never at build time: the ids may only be set where the app runs.
  await connection();
  if (process.env.CLEANHOUR_SOURCE === "sample") return buildSample();
  const { ids, error } = await cachedIds();
  if (!ids) return error ? { ...buildSample(), notice: `Showing sample data: ${error}.` } : buildSample();
  try {
    return await readTestnet(ids);
  } catch (e) {
    return { ...buildSample(), notice: `Showing sample data: Hedera testnet could not be read (${(e as Error).message.slice(0, 140)}).` };
  }
});
