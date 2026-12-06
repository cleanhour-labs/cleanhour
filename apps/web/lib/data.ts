// The one data seam. Pages call getData() and never know where the numbers came from.
// Hedera testnet or mainnet (the visitor's switch, a cookie), with ids read from the agents' ENS names
// (see lib/ids.ts); labelled sample data when CLEANHOUR_SOURCE=sample. If the network cannot be read,
// the screens show sample data and say why.
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { loadIds } from "./ids.ts";
import { buildLive, readSince } from "./live.ts";
import { tokenCreatedSec, topicSince } from "./mirror.ts";
import { NET_COOKIE, NET_INFO, netOf, type Net } from "./network.ts";
import { fetchPlants } from "./plants.ts";
import { buildSample } from "./sample.ts";
import type { DataSet, Ids } from "./types.ts";

async function readLive(net: Net, ids: Ids): Promise<DataSet> {
  const now = new Date();
  const since = readSince(now);
  const meterPlants = Object.keys(ids.meter);
  // Audit topics outlive a testnet reset, but serials restart with each new collection: read audit
  // entries only from the current collection's creation, so an old run's serial never joins a new one.
  const auditSince = Math.max(since, (await tokenCreatedSec(net, ids.collection)) ?? 0);
  const [signedUp, buyer, issuer, seller, market, ...meters] = await Promise.all([
    fetchPlants(net).catch(() => null),
    topicSince(net, ids.audit.buyer, auditSince),
    topicSince(net, ids.audit.issuer, auditSince),
    topicSince(net, ids.audit.seller, auditSince),
    topicSince(net, ids.market, since),
    ...meterPlants.map((p) => topicSince(net, ids.meter[p], since)),
  ]);
  const realPlants = (signedUp ?? []).filter((p) => p.meter.source === "deye" || p.meter.source === "enode").map((p) => p.name);
  const live = buildLive({ ids, now, realPlants, audit: { buyer, issuer, seller }, market, meter: Object.fromEntries(meterPlants.map((p, i) => [p, meters[i]])) });
  return { ...live, source: net, network: net };
}

// ENS records change rarely: resolve them at most every 10 minutes per server instance and network.
// A failed lookup is kept for a minute, so a page that is not published yet does not hit Sepolia on every view.
const idsCache = new Map<Net, { at: number; value: Awaited<ReturnType<typeof loadIds>> }>();
async function cachedIds(net: Net) {
  const hit = idsCache.get(net);
  if (hit && Date.now() - hit.at < (hit.value.ids ? 600_000 : 60_000)) return hit.value;
  const value = await loadIds(process.env, undefined, net);
  idsCache.set(net, { at: Date.now(), value });
  return value;
}

/** The network this visitor chose with the header switch; testnet when unset. */
export const getNet = cache(async (): Promise<Net> => netOf((await cookies()).get(NET_COOKIE)?.value));

export const getData = cache(async (): Promise<DataSet> => {
  // Decide per request, never at build time: the ids may only be set where the app runs.
  await connection();
  const net = await getNet();
  if (process.env.CLEANHOUR_SOURCE === "sample") return { ...buildSample(), network: net };
  const { ids, error } = await cachedIds(net);
  if (!ids) return error ? { ...buildSample(), network: net, notice: `Showing sample data: ${error}.` } : { ...buildSample(), network: net };
  try {
    return await readLive(net, ids);
  } catch (e) {
    return { ...buildSample(), network: net, notice: `Showing sample data: Hedera ${NET_INFO[net].label.toLowerCase()} could not be read (${(e as Error).message.slice(0, 140)}).` };
  }
});
