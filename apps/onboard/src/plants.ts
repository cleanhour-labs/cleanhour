// Sign-up for a plant: its seller agent (account + key on this server), meter and audit topics, a little funding,
// then its ENS name (async, one Sepolia job at a time). Idempotent by name and resumable: each step is saved before
// the next. Meter sources and funding come from the network config (real money: vendor-read meters only).
import { stationLatest } from "../../seller/src/deye.ts";
import crypto from "node:crypto";
import { AccountCreateTransaction, AccountId, Hbar, TopicCreateTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import {
  LAGOS_ZONE,
  RESERVED,
  NAME,
  audit,
  cfg,
  link,
  loadPlant,
  loadRecord,
  makeClient,
  operator,
  ownerHash,
  plantKey,
  registeredPlants,
  savePlant,
  toUnits,
  usdToken,
  agentKey,
  listAgents,
  loadAgent,
  saveAgent,
  type MeterSource,
  type PlantRecord,
} from "@cleanhour/hedera";
import { ensureBuyerName, ensurePlantName } from "@cleanhour/ens";

export class PlantError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_PLANTS = 10;
export const PLANT_FUNDING = cfg.plantFunding;
/** The Lagos grid zone, as a box: plants elsewhere can't sell into it. */
export const LAGOS_BOX = { lat: [6.3, 6.8], lon: [2.7, 4.4] } as const;
/** Which meter sources this network lets people use. Real money: vendor-read meters only. */
export const sourcesAllowed = (): MeterSource[] => cfg.plantSources;

export interface PlantInput {
  name: string;
  tech: "solar" | "wind";
  capacityKw: number;
  lat: number;
  lon: number;
  place: string;
  source: MeterSource;
  stationId?: string;
}

export function parsePlant(v: unknown): PlantInput {
  const b = (v ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim().toLowerCase() : "";
  if (!NAME.test(name) || RESERVED.has(name)) throw new PlantError(400, "name must be 3-24 of a-z, 0-9, - and not reserved");
  if (b.tech !== "solar" && b.tech !== "wind") throw new PlantError(400, "type must be solar or wind");
  const cap = Number(b.capacityKw);
  if (!Number.isFinite(cap) || cap < 1 || cap > 5000) throw new PlantError(400, "size must be 1 to 5,000 kW");
  const lat = Math.round(Number(b.lat) * 100) / 100;
  const lon = Math.round(Number(b.lon) * 100) / 100;
  if (!(lat >= LAGOS_BOX.lat[0] && lat <= LAGOS_BOX.lat[1] && lon >= LAGOS_BOX.lon[0] && lon <= LAGOS_BOX.lon[1])) throw new PlantError(400, "the plant must be in the Lagos zone (lat 6.30-6.80, lon 2.70-4.40)");
  const place = typeof b.place === "string" ? b.place.replace(/[^\p{L}\p{N} ,.'-]/gu, "").trim().slice(0, 40) : "";
  if (place.length < 2) throw new PlantError(400, "place: a short area name, e.g. Lekki");
  const source = b.source as MeterSource;
  if (!sourcesAllowed().includes(source)) throw new PlantError(400, `meter must be one of: ${sourcesAllowed().join(", ")}`);
  let stationId: string | undefined;
  if (source === "deye") {
    stationId = typeof b.stationId === "string" ? b.stationId.trim() : String(b.stationId ?? "");
    if (!/^\d{1,12}$/.test(stationId)) throw new PlantError(400, "Deye station id: the number shown in your Deye app");
  }
  return { name, tech: b.tech, capacityKw: Math.round(cap * 10) / 10, lat, lon, place, source, ...(stationId ? { stationId } : {}) };
}

export const pushTokenHash = (token: string) => crypto.createHash("sha256").update(`cleanhour-push:${token}`).digest("hex");

/** Create, resume or return a plant. Returns the push token only when it was just made (shown once). */
export async function createPlant(input: PlantInput, ownerId: string, log: (s: string) => void = console.log): Promise<{ plant: PlantRecord; pushToken?: string }> {
  if (!sourcesAllowed().includes(input.source)) throw new PlantError(403, "that meter type is not allowed on this network");
  const owner = ownerHash(ownerId);
  const any = loadRecord(input.name);
  if (any && (any.role !== "seller" || any.owner !== owner)) throw new PlantError(409, "that name is taken");
  let r = loadPlant(input.name);
  if (r?.status === "active") return { plant: r };
  if (!r && registeredPlants().filter((x) => x.status !== "retired").length >= MAX_PLANTS) throw new PlantError(429, `the market has its ${MAX_PLANTS} plants`);
  if (!r) await checkStation(input); // before any account is created or funded
  let pushToken: string | undefined;
  r ??= {
    v: 1,
    name: input.name,
    role: "seller",
    owner,
    createdAt: new Date().toISOString(),
    status: "creating",
    spec: { tech: input.tech, capacityKw: input.capacityKw, simulated: input.source === "sim", lat: input.lat, lon: input.lon, place: input.place, zone: LAGOS_ZONE },
    meter: { source: input.source, ...(input.stationId ? { stationId: input.stationId } : {}), connectedAt: new Date().toISOString() },
    accounts: {},
    txs: {},
  };
  if (input.source === "push" && !r.meter.tokenHash) {
    pushToken = crypto.randomBytes(24).toString("base64url");
    r.meter.tokenHash = pushTokenHash(pushToken);
  }
  savePlant(r);

  const op = operator();
  const key = plantKey(r.name);
  if (!r.accounts.seller) {
    const resp = await new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(new Hbar(PLANT_FUNDING.hbar)).setMaxAutomaticTokenAssociations(10).setAccountMemo(`cleanhour seller agent ${r.name}`).execute(op.client);
    r.accounts.seller = (await resp.getReceipt(op.client)).accountId!.toString();
    r.txs.seller = resp.transactionId.toString();
    savePlant(r);
    log(`  ${r.name} seller agent: ${r.accounts.seller} ${link.tx(r.txs.seller)}`);
  }
  for (const [field, memo] of [
    ["meterTopic", `cleanhour meter ${r.name}`],
    ["auditTopic", `cleanhour audit ${r.name}`],
  ] as const) {
    if (r[field]) continue;
    const resp = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey).execute(op.client);
    r[field] = (await resp.getReceipt(op.client)).topicId!.toString();
    r.txs[field] = resp.transactionId.toString();
    savePlant(r);
    log(`  ${r.name} ${field}: ${r[field]} ${link.topic(r[field]!)}`);
  }
  if (!r.txs.fund) {
    // USD for the issuer's x402 fee (0.0003 per call): test USD on test networks, a few cents of USDC otherwise.
    const units = toUnits(PLANT_FUNDING.usd);
    const resp = await new TransferTransaction().addTokenTransfer(usdToken(), op.id, -units).addTokenTransfer(usdToken(), r.accounts.seller!, units).setTransactionMemo(`fund ${r.name} issuance fees`).execute(op.client);
    await resp.getReceipt(op.client);
    r.txs.fund = resp.transactionId.toString();
    r.fundedUSD = PLANT_FUNDING.usd;
    savePlant(r);
  }
  if (!r.txs.created) {
    const id = AccountId.fromString(r.accounts.seller!);
    const { txId } = await audit(r.auditTopic!, { role: "seller", id, key, client: makeClient(id, key) }, r.name, "plant.created", `created:${r.name}`, {
      name: r.name,
      owner,
      spec: r.spec,
      meter: { source: r.meter.source }, // never the Deye station id: this topic is public and permanent
      accounts: r.accounts,
      meterTopic: r.meterTopic,
      funded: { usd: r.fundedUSD, tx: r.txs.fund },
    });
    r.txs.created = txId;
  }
  r.status = "active";
  r.ens ??= { status: "pending" };
  savePlant(r);
  queueEns(r.name, log);
  return { plant: r, pushToken };
}

// ENS jobs run one at a time (one Sepolia owner key, so no nonce clashes) and resume after a restart.
let ensChain: Promise<unknown> = Promise.resolve();
const queued = new Set<string>();
export function queueEns(name: string, log: (s: string) => void = console.log) {
  if (queued.has(name)) return;
  queued.add(name);
  ensChain = ensChain.then(async () => {
    const p = loadPlant(name);
    if (!p || p.status !== "active" || p.ens?.status === "done") return;
    try {
      await ensurePlantName(p, plantKey(name), (ens) => savePlant({ ...(loadPlant(name) ?? p), ens }), log);
      log(`  ${name}: ENS name ready`);
    } catch (e) {
      const cur = loadPlant(name) ?? p;
      savePlant({ ...cur, ens: { ...(cur.ens ?? { status: "pending" }), status: "failed", error: (e as Error).message.slice(0, 200) } });
      log(`  ${name}: ENS failed: ${(e as Error).message}`);
    } finally {
      queued.delete(name);
    }
  });
}
/** A signed-up buyer's name, on the same one-at-a-time Sepolia queue. */
export function queueBuyerEns(name: string, log: (s: string) => void = console.log) {
  if (queued.has(`b:${name}`)) return;
  queued.add(`b:${name}`);
  ensChain = ensChain.then(async () => {
    const b = loadAgent(name);
    if (!b || b.status !== "active" || b.ens?.status === "done" || !b.accounts.buyer || !b.auditTopic) return;
    try {
      await ensureBuyerName(b, agentKey(name, "buyer"), (ens) => saveAgent({ ...(loadAgent(name) ?? b), ens }), log);
      log(`  ${name}: ENS name ready`);
    } catch (e) {
      const cur = loadAgent(name) ?? b;
      saveAgent({ ...cur, ens: { ...(cur.ens ?? { status: "pending" }), status: "failed", error: (e as Error).message.slice(0, 200) } });
      log(`  ${name}: ENS failed: ${(e as Error).message}`);
    } finally {
      queued.delete(`b:${name}`);
    }
  });
}

export function resumeEns(log: (s: string) => void = console.log) {
  for (const p of registeredPlants()) if (p.status === "active" && p.ens?.status !== "done") queueEns(p.name, log);
  for (const b of listAgents()) if (b.ens?.status !== "done") queueBuyerEns(b.name, log);
}

/**
 * A Deye plant is checked before we spend anything on it: the station must answer on Deye through our account (so it
 * is real and shared with us), and must not already be selling as another plant or as our own roof (the same sunlight
 * would be certified twice). Errors never say whose station it is.
 */
export async function checkStation(
  input: Pick<PlantInput, "name" | "source" | "stationId">,
  deps: { latest: (id: string) => Promise<unknown>; plants: () => PlantRecord[]; fleetStation: () => string | undefined } = {
    latest: stationLatest,
    plants: registeredPlants,
    fleetStation: () => process.env.DEYE_STATION_ID?.trim(),
  },
): Promise<void> {
  if (input.source !== "deye" || !input.stationId) return;
  const id = input.stationId;
  const taken = id === deps.fleetStation() || deps.plants().some((p) => p.name !== input.name && p.status !== "retired" && p.meter.stationId === id);
  if (taken) throw new PlantError(409, "that Deye station is already selling on Cleanhour as another plant");
  let seen: unknown;
  try {
    seen = await deps.latest(id);
  } catch (e) {
    const m = String((e as Error).message);
    if (/ code /.test(m)) throw new PlantError(400, "we can't see that Deye station: in Deye Cloud, share it (view only) with our Deye account, wait a minute, then try again");
    throw new PlantError(503, "Deye didn't answer: try again in a minute");
  }
  if (!seen) throw new PlantError(400, "we can't read that Deye station yet: check it's shared with our Deye account and the inverter is online, then try again");
}

