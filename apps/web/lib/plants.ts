// Signed-up plants (testnet): their public record from the sign-up API, and what they did from their own meter and
// audit topics on Hedera. Messages are DATA: parsed strictly, accepted only from the plant's own seller account.
import { AGENT_NAME, apiBase } from "./agents.ts";
import { assemble, parseEvents } from "./live.ts";
import { topicSince } from "./mirror.ts";
import type { Net } from "./network.ts";
import type { AuditEntry } from "./types.ts";

const ID = /^0\.0\.\d{1,12}$/;
export type MeterSource = "sim" | "push" | "deye" | "enode";
export const TRUST: Record<MeterSource, { label: string; tone: string; note: string }> = {
  deye: { label: "vendor-verified", tone: "text-green", note: "read by us from the inverter maker's cloud" },
  enode: { label: "vendor-verified", tone: "text-green", note: "read through Enode from the inverter maker" },
  push: { label: "self-reported", tone: "text-coral-text", note: "sent by the owner's own meter; physics-checked, not verified" },
  sim: { label: "simulated", tone: "text-muted", note: "weather at its place times its size (test network only)" },
};

export interface PlantPublic {
  name: string;
  createdAt: string;
  status: string;
  spec: { tech: "solar" | "wind"; capacityKw: number; lat: number; lon: number; place: string; zone: string };
  meter: { source: MeterSource; connectedAt?: string };
  accounts: { seller: string };
  meterTopic: string;
  auditTopic: string;
  ens?: { status: "pending" | "done" | "failed"; name?: string };
  fundedUSD?: string;
  txs: Record<string, string>;
}

function clean(x: unknown): PlantPublic | null {
  const r = x as PlantPublic;
  if (!r || typeof r !== "object" || typeof r.name !== "string" || !AGENT_NAME.test(r.name)) return null;
  if (![r.accounts?.seller, r.meterTopic, r.auditTopic].every((v) => typeof v === "string" && ID.test(v))) return null;
  if (!r.spec || (r.spec.tech !== "solar" && r.spec.tech !== "wind") || !(r.spec.capacityKw > 0)) return null;
  if (!r.meter || !(r.meter.source in TRUST)) return null;
  return r;
}

async function api<T>(net: Net, path: string): Promise<T | null> {
  try {
    const res = await fetch(`${apiBase(net)}${path}`, { next: { revalidate: 20 }, signal: AbortSignal.timeout(6000) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}
export async function fetchPlants(net: Net): Promise<PlantPublic[] | null> {
  const r = await api<{ plants: unknown[] }>(net, "/api/plants");
  return r ? r.plants.map(clean).filter((x): x is PlantPublic => !!x) : null;
}
export async function fetchPlant(net: Net, name: string): Promise<PlantPublic | null> {
  if (!AGENT_NAME.test(name)) return null;
  return clean(await api<unknown>(net, `/api/plants/${name}`));
}

export interface PlantReading {
  hour: string;
  kWh: number;
  source: string;
  seq: number;
  at: string;
}
export interface PlantActivity {
  readings: PlantReading[]; // newest first
  certificates: { hour: string; serials: number[] }[];
  refused: { hour: string; reason: string }[];
  sold: { serial: number; to: string; priceUSD: string; at: string }[];
  entries: AuditEntry[];
}

export async function plantActivity(net: Net, p: PlantPublic): Promise<PlantActivity> {
  const since = Math.floor(Date.parse(p.createdAt) / 1000) - 60;
  const [meterRaw, auditRaw] = await Promise.all([topicSince(net, p.meterTopic, since, 10), topicSince(net, p.auditTopic, since, 10)]);
  const readings: PlantReading[] = [];
  for (const m of assemble(meterRaw)) {
    if (m.payer !== p.accounts.seller || m.text.length > 1000) continue;
    try {
      const r = JSON.parse(m.text) as { v?: number; plant?: string; hour?: string; kWh?: string; source?: string };
      if (r.v !== 1 || r.plant !== p.name || typeof r.hour !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}Z$/.test(r.hour) || typeof r.kWh !== "string" || !/^\d+\.\d{3}$/.test(r.kWh)) continue;
      readings.push({ hour: r.hour, kWh: Number(r.kWh), source: String(r.source ?? ""), seq: m.seq, at: m.at });
    } catch {
      /* not a reading */
    }
  }
  const events = parseEvents("seller", assemble(auditRaw), new Set([p.accounts.seller]));
  const certificates: PlantActivity["certificates"] = [];
  const refused: PlantActivity["refused"] = [];
  for (const e of events.filter((x) => x.type === "issue.request")) {
    const results = Array.isArray(e.data.results) ? (e.data.results as { hour?: unknown; status?: unknown; serials?: unknown; reason?: unknown }[]) : [];
    for (const r of results) {
      if (typeof r.hour !== "string") continue;
      const serials = Array.isArray(r.serials) ? r.serials.filter((n): n is number => Number.isInteger(n)) : [];
      if ((r.status === "issued" || r.status === "duplicate") && serials.length) certificates.push({ hour: r.hour, serials });
      if (r.status === "rejected") refused.push({ hour: r.hour, reason: typeof r.reason === "string" ? r.reason.slice(0, 160) : "refused" });
    }
  }
  const sold = events
    .filter((e) => e.type === "sold" && Number.isInteger(e.data.serial))
    .map((e) => ({ serial: e.data.serial as number, to: String(e.data.to ?? ""), priceUSD: String(e.data.price ?? "?"), at: e.at }));
  return {
    readings: readings.reverse(),
    certificates: certificates.reverse(),
    refused: refused.reverse(),
    sold: sold.reverse(),
    entries: events.map((e) => ({ ...e, topic: "seller" })),
  };
}
