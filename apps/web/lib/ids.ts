// Public testnet ids. By default they come from the agents' ENS names on Sepolia (lib/ens.ts);
// a state file (state/testnet.json) can override that. Only ids are read: no key ever comes through here.
import { NET_INFO, type Net } from "./network.ts";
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
  if (!isId(a.buyer) || !isId(a.seller) || !isId(a.issuer)) return null;
  const meter: Record<string, string> = {};
  for (const [plant, topic] of Object.entries(meterIn)) if (/^[a-z0-9-]{1,32}$/.test(plant) && isId(topic)) meter[plant] = topic;
  return {
    collection: st.collection,
    usdToken: st.usdToken,
    market: st.topics!.market as string,
    audit: { buyer: audit.buyer, issuer: audit.issuer, seller: audit.seller },
    meter,
    accounts: { buyer: a.buyer, seller: a.seller, issuer: a.issuer, ...(isId(a.treasury) ? { treasury: a.treasury } : {}), ...(isId(a.battery) ? { battery: a.battery } : {}) },
  };
}

export type EnsLoader = (root: string, net: Net) => Promise<{ ids: Ids | null; error?: string }>;

const defaultEns: EnsLoader = async (root, net) => (await import("./ens.ts")).idsFromEns(root, undefined, net);

const ENS_ROOT = /^([a-z0-9-]{1,40}\.){0,2}[a-z0-9-]{1,40}\.eth$/;
/** Testnet agents live under test.cleanhour.eth; the plain cleanhour.eth names carry the Hedera mainnet agents. */
export const TESTNET_ENS_ROOT = NET_INFO.testnet.ensRoot;

/**
 * Where the ids come from, in order:
 * 1. CLEANHOUR_TESTNET_STATE: the contents of state/testnet.json as one JSON string.
 * 2. CLEANHOUR_STATE_FILE: a path to that file (local runs).
 * 3. ENS: the records under CLEANHOUR_ENS (default test.cleanhour.eth, the testnet agents) on Sepolia. CLEANHOUR_ENS=off turns this off.
 * Mainnet reads only ENS: the records under CLEANHOUR_MAINNET_ENS (default cleanhour.eth).
 * Returns null ids when none applies, so the interface shows labelled sample data.
 */
export async function loadIds(env: Record<string, string | undefined> = process.env, fromEns?: EnsLoader, net: Net = "testnet"): Promise<{ ids: Ids | null; error?: string }> {
  try {
    if (net === "mainnet") {
      const root = env.CLEANHOUR_MAINNET_ENS || NET_INFO.mainnet.ensRoot;
      if (!ENS_ROOT.test(root)) return { ids: null, error: `CLEANHOUR_MAINNET_ENS is not an .eth name` };
      const load = fromEns ?? defaultEns;
      return await load(root, net);
    }
    if (env.CLEANHOUR_TESTNET_STATE) {
      const ids = idsFromState(JSON.parse(env.CLEANHOUR_TESTNET_STATE));
      return ids ? { ids } : { ids: null, error: "CLEANHOUR_TESTNET_STATE is missing an account, token or topic id" };
    }
    if (env.CLEANHOUR_STATE_FILE) {
      const { readFile } = await import("node:fs/promises");
      const ids = idsFromState(JSON.parse(await readFile(env.CLEANHOUR_STATE_FILE, "utf8")));
      return ids ? { ids } : { ids: null, error: "the state file is missing an account, token or topic id" };
    }
    if (env.CLEANHOUR_ENS === "off") return { ids: null };
    const root = env.CLEANHOUR_ENS || TESTNET_ENS_ROOT;
    if (!ENS_ROOT.test(root)) return { ids: null, error: `CLEANHOUR_ENS is not an .eth name` };
    const load = fromEns ?? defaultEns;
    return await load(root, net);
  } catch (e) {
    return { ids: null, error: `${net} ids could not be read (${(e as Error).message.slice(0, 120)})` };
  }
}
