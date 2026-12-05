// Every plant the market knows: the fleet's (cfg.plants) plus plants people signed up (state/<net>/agents/*.json,
// role "seller"). One lookup used by the issuer, the seller, the market parser and the buyer, so a new plant is
// handled exactly like roof-lagos. Records are written by the sign-up service on this machine only.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg, type PlantSpec } from "./config.ts";
import { PrivateKey } from "@hiero-ledger/sdk";
import { loadState } from "./state.ts";
import type { SellerContext } from "./agent-context.ts";

export type MeterSource = "deye" | "sim" | "push" | "enode";
/** How much a reading can be trusted, by who produced the numbers. */
export type Trust = "vendor" | "self" | "simulated";
export const trustOf = (s: MeterSource): Trust => (s === "sim" ? "simulated" : s === "push" ? "self" : "vendor");
const RANK: Record<Trust, number> = { simulated: 0, self: 1, vendor: 2 };
export const trustAtLeast = (t: Trust, min: Trust) => RANK[t] >= RANK[min];

export interface PlantRecord {
  v: 1;
  name: string;
  role: "seller";
  owner: string; // sha256 of the Privy user id
  createdAt: string;
  status: "creating" | "active" | "retired";
  spec: PlantSpec;
  meter: { source: MeterSource; stationId?: string; tokenHash?: string; connectedAt?: string };
  accounts: { seller?: string };
  meterTopic?: string;
  auditTopic?: string;
  ens?: { status: "pending" | "done" | "failed"; name?: string; resolver?: string; meterKey?: string; error?: string; txs?: Record<string, string> };
  fundedUSD?: string;
  txs: Record<string, string>;
}

export const agentsDir = () => path.join(ROOT, "state", cfg.network, "agents");

let cache: { at: number; list: PlantRecord[] } | null = null;
/** Signed-up plants (any status), re-read at most every 10 s. */
export function registeredPlants(): PlantRecord[] {
  if (cache && Date.now() - cache.at < 10_000) return cache.list;
  const dir = agentsDir();
  const list = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => {
          try {
            return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as PlantRecord;
          } catch {
            return null;
          }
        })
        .filter((r): r is PlantRecord => !!r && r.role === "seller" && !cfg.plants[r.name])
    : [];
  cache = { at: Date.now(), list };
  return list;
}
export const clearPlantCache = () => (cache = null);

export function plantRecord(name: string): PlantRecord | undefined {
  return registeredPlants().find((r) => r.name === name && r.status === "active");
}

/** The plant's spec: a fleet plant, or an active signed-up plant. undefined = unknown plant. */
export function plantSpec(name: string): PlantSpec | undefined {
  return cfg.plants[name] ?? plantRecord(name)?.spec;
}

/** Where a plant's readings come from. */
export function plantSource(name: string): MeterSource | undefined {
  const fleet = cfg.plants[name];
  if (fleet) return fleet.simulated ? "sim" : "deye";
  return plantRecord(name)?.meter.source;
}

/** The account that sells a plant's certificates: the fleet's seller, or the plant's own agent. */
export function plantSeller(name: string): string | undefined {
  if (cfg.plants[name]) return loadState().accounts.seller;
  return plantRecord(name)?.accounts.seller;
}

/** Every account that sells (for market sender checks). */
export function sellerAccounts(): string[] {
  const own = loadState().accounts.seller;
  return [...(own ? [own] : []), ...registeredPlants().filter((r) => r.status === "active" && r.accounts.seller).map((r) => r.accounts.seller!)];
}

export const zoneOf = (plant: string): string | undefined => plantSpec(plant)?.zone ?? cfg.storage[plant]?.zone;

/** Any record by name from the shared agents directory (buyer or plant). */
export function loadRecord(name: string): { role: string; owner: string; status: string } | null {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/.test(name)) return null;
  const f = path.join(agentsDir(), `${name}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}
export function loadPlant(name: string): PlantRecord | null {
  const r = loadRecord(name);
  return r?.role === "seller" ? (r as PlantRecord) : null;
}
export function savePlant(r: PlantRecord) {
  fs.mkdirSync(agentsDir(), { recursive: true });
  const f = path.join(agentsDir(), `${r.name}.json`);
  fs.writeFileSync(`${f}.tmp`, `${JSON.stringify(r, null, 2)}\n`);
  fs.renameSync(`${f}.tmp`, f);
  clearPlantCache();
}

/** A plant agent's key (generated once, 0600, never logged). */
export function plantKey(name: string): PrivateKey {
  const f = path.join(agentsDir(), "keys", `${name}.seller.key`);
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    fs.writeFileSync(f, PrivateKey.generateECDSA().toStringDer(), { mode: 0o600, flag: "wx" });
  }
  return PrivateKey.fromStringDer(fs.readFileSync(f, "utf8").trim());
}

/** The runner's view of an active plant: it runs as its own seller agent. */
export function plantContext(r: PlantRecord): SellerContext {
  if (r.status !== "active" || !r.accounts.seller || !r.meterTopic || !r.auditTopic) throw new Error(`${r.name} is not fully created`);
  return { role: "seller", name: r.name, accounts: { seller: r.accounts.seller }, keys: { seller: plantKey(r.name) }, meterTopic: r.meterTopic, auditTopic: r.auditTopic };
}
