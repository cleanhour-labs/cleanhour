// Public testnet ids, taken from the state file the agents' setup writes (state/testnet.json).
// Only ids are read: no key ever comes through here. Anything malformed means "not configured".
import type { Ids } from "./types.ts";

const ID = /^0\.0\.\d{1,12}$/;
const isId = (x: unknown): x is string => typeof x === "string" && ID.test(x);

/** Map the agents' state shape to the ids the interface needs. null if any required id is missing. */
export function idsFromState(s: unknown): Ids | null {
  if (!s || typeof s !== "object") return null;
  const st = s as { accounts?: Record<string, unknown>; usdToken?: unknown; collection?: unknown; topics?: { meter?: Record<string, unknown>; audit?: Record<string, unknown>; market?: unknown } };
  const a = st.accounts ?? {};
  const audit = st.topics?.audit ?? {};
  const meterIn = st.topics?.meter ?? {};
  if (!isId(st.collection) || !isId(st.usdToken) || !isId(st.topics?.market)) return null;
  if (!isId(audit.buyer) || !isId(audit.issuer) || !isId(audit.seller)) return null;
  if (!isId(a.buyer) || !isId(a.seller) || !isId(a.issuer) || !isId(a.treasury)) return null;
  const meter: Record<string, string> = {};
  for (const [plant, topic] of Object.entries(meterIn)) if (/^[a-z0-9-]{1,32}$/.test(plant) && isId(topic)) meter[plant] = topic;
  return {
    collection: st.collection,
    usdToken: st.usdToken,
    market: st.topics!.market as string,
    audit: { buyer: audit.buyer, issuer: audit.issuer, seller: audit.seller },
    meter,
    accounts: { buyer: a.buyer, seller: a.seller, issuer: a.issuer, treasury: a.treasury },
  };
}

/**
 * Where the ids come from, in order:
 * 1. CLEANHOUR_TESTNET_STATE: the contents of state/testnet.json as one JSON string (for a deploy).
 * 2. CLEANHOUR_STATE_FILE: a path to that file (for local runs, e.g. ../../state/testnet.json).
 * Returns null when neither is set, so the interface keeps showing labelled sample data.
 */
export async function loadIds(env: Record<string, string | undefined> = process.env): Promise<{ ids: Ids | null; error?: string }> {
  try {
    if (env.CLEANHOUR_TESTNET_STATE) {
      const ids = idsFromState(JSON.parse(env.CLEANHOUR_TESTNET_STATE));
      return ids ? { ids } : { ids: null, error: "CLEANHOUR_TESTNET_STATE is missing an account, token or topic id" };
    }
    if (env.CLEANHOUR_STATE_FILE) {
      const { readFile } = await import("node:fs/promises");
      const ids = idsFromState(JSON.parse(await readFile(env.CLEANHOUR_STATE_FILE, "utf8")));
      return ids ? { ids } : { ids: null, error: "the state file is missing an account, token or topic id" };
    }
  } catch (e) {
    return { ids: null, error: `testnet ids could not be read (${(e as Error).message.slice(0, 120)})` };
  }
  return { ids: null };
}
