// The one data seam. Pages call getData() and never know where the numbers came from.
// Testnet when the public ids are configured (see lib/ids.ts), labelled sample data otherwise.
// If testnet is configured but cannot be read, the screens show sample data and say why.
import { cache } from "react";
import { connection } from "next/server";
import { loadIds } from "./ids.ts";
import { buildLive, readSince } from "./live.ts";
import { topicSince } from "./mirror.ts";
import { buildSample } from "./sample.ts";
import type { DataSet, Ids } from "./types.ts";

async function readTestnet(ids: Ids): Promise<DataSet> {
  const now = new Date();
  const since = readSince(now);
  const meterPlants = Object.keys(ids.meter);
  const [buyer, issuer, seller, market, ...meters] = await Promise.all([
    topicSince(ids.audit.buyer, since),
    topicSince(ids.audit.issuer, since),
    topicSince(ids.audit.seller, since),
    topicSince(ids.market, since),
    ...meterPlants.map((p) => topicSince(ids.meter[p], since)),
  ]);
  return buildLive({ ids, now, audit: { buyer, issuer, seller }, market, meter: Object.fromEntries(meterPlants.map((p, i) => [p, meters[i]])) });
}

export const getData = cache(async (): Promise<DataSet> => {
  // Decide per request, never at build time: the ids may only be set where the app runs.
  await connection();
  if (process.env.CLEANHOUR_SOURCE === "sample") return buildSample();
  const { ids, error } = await loadIds();
  if (!ids) return error ? { ...buildSample(), notice: `Testnet is not connected: ${error}.` } : buildSample();
  try {
    return await readTestnet(ids);
  } catch (e) {
    return { ...buildSample(), notice: `Hedera testnet could not be read just now (${(e as Error).message.slice(0, 140)}).` };
  }
});
