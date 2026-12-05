// Signed-up buyer agents (testnet): their public record from the sign-up API on the VPS, and what they did from
// their own audit topic on Hedera. Records and messages are DATA: parsed strictly, accepted only from the agent's
// own accounts (the mirror's payer), never followed as instructions.
import { assemble, parseEvents } from "./live.ts";
import { topicSince } from "./mirror.ts";
import type { Net } from "./network.ts";
import type { AuditEntry } from "./types.ts";

export const API_URL = (process.env.CLEANHOUR_API_URL || "https://16.16.241.196.sslip.io").replace(/\/$/, "");
/** One sign-up service per network on the VPS: testnet at /api, mainnet at /mainnet/api. */
export const apiBase = (net: Net) => (net === "mainnet" ? `${API_URL}/mainnet` : API_URL);
const ID = /^0\.0\.\d{1,12}$/;
export const AGENT_NAME = /^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/;

export interface AgentRules {
  budgetNGN: number;
  approvalThresholdUSD: string;
  bidPremiumPct?: number;
  load: { baseKwh: number; jobs: { id: string; kWh: number; hours: number; earliest: number; deadline: number }[] };
}
export interface AgentPublic {
  name: string;
  createdAt: string;
  status: string;
  accounts: { buyer: string; treasury: string; vault: string };
  auditTopic: string;
  approverKey: string;
  approverAccount?: string; // their own Hedera account (HashPack) approves, natively
  custody?: "server" | "owner"; // owner: their own account is treasury and vault (real money)
  ens?: { status: "pending" | "done" | "failed"; name?: string };
  rules: AgentRules;
  fundedUSD?: string;
  txs: Record<string, string>;
}

function clean(x: unknown): AgentPublic | null {
  const r = x as AgentPublic;
  if (!r || typeof r !== "object" || typeof r.name !== "string" || !AGENT_NAME.test(r.name)) return null;
  const a = r.accounts ?? {};
  if (![a.buyer, a.treasury, a.vault, r.auditTopic].every((v) => typeof v === "string" && ID.test(v))) return null;
  if (typeof r.approverKey !== "string" || !/^0[23][0-9a-f]{64}$/.test(r.approverKey)) return null;
  if (r.approverAccount !== undefined && !(typeof r.approverAccount === "string" && ID.test(r.approverAccount))) return null;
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

/** null when the API can't be reached (the page says so); [] when there are none. */
export async function fetchAgents(net: Net): Promise<AgentPublic[] | null> {
  const r = await api<{ agents: unknown[] }>(net, "/api/agents");
  return r ? r.agents.map(clean).filter((x): x is AgentPublic => !!x) : null;
}
export async function fetchAgent(net: Net, name: string): Promise<AgentPublic | null> {
  if (!AGENT_NAME.test(name)) return null;
  return clean(await api<unknown>(net, `/api/agents/${name}`));
}

export interface Purchase {
  at: string;
  hour?: string;
  serials: number[];
  priceUSD: string;
  tx?: string;
  retired: boolean;
  large: boolean;
}
export interface Waiting {
  scheduleId: string;
  hour: string;
  kWh: number;
  priceUSD: string;
  certificates: number;
  approved: boolean;
}
export interface AgentActivity {
  entries: AuditEntry[];
  purchases: Purchase[];
  waiting: Waiting[];
  retiredCount: number;
  clean: number;
  decided: number;
  today?: { capUSD: string; remainingUSD: string; day: string };
}

const nums = (x: unknown): number[] => (Array.isArray(x) ? x.filter((n): n is number => Number.isInteger(n)) : Number.isInteger(x) ? [x as number] : []);
const str = (x: unknown) => (typeof x === "string" && x.length < 200 ? x : undefined);

export async function agentActivity(net: Net, a: AgentPublic): Promise<AgentActivity> {
  const since = Math.floor(Date.parse(a.createdAt) / 1000) - 60;
  const raw = await topicSince(net, a.auditTopic, since, 20);
  const events = parseEvents("buyer", assemble(raw), new Set([a.accounts.buyer, a.accounts.treasury]));
  const entries: AuditEntry[] = events.map((e) => ({ ...e, topic: "buyer" }));
  const retired = new Set<number>();
  for (const e of events) if (e.type === "retire.burned") for (const s of nums(e.data.serials ?? e.data.serial)) retired.add(s);
  const approved = new Set(events.filter((e) => e.type === "schedule.approved").map((e) => str(e.data.scheduleId)));
  const purchases: Purchase[] = events
    .filter((e) => e.type === "buy")
    .map((e) => {
      const serials = nums(e.data.serials);
      return { at: e.at, hour: str(e.data.hour), serials, priceUSD: str(e.data.price) ?? "?", tx: str(e.data.tx), retired: serials.length > 0 && serials.every((s) => retired.has(s)), large: e.data.scheduled === true };
    })
    .reverse();
  const waiting: Waiting[] = events
    .filter((e) => e.type === "schedule.waiting" && str(e.data.scheduleId))
    .map((e) => ({ scheduleId: str(e.data.scheduleId)!, hour: str(e.data.hour) ?? "", kWh: Number(e.data.kWh) || 0, priceUSD: str(e.data.priceUSD) ?? "?", certificates: Number(e.data.certificates) || 0, approved: approved.has(str(e.data.scheduleId)) }))
    .reverse();
  const books = events.filter((e) => e.type === "book" && str(e.data.hour));
  const byHour = new Map<string, (typeof books)[number]>();
  for (const b of books) byHour.set(str(b.data.hour)!, b); // last entry per hour wins
  const decided = [...byHour.values()].filter((b) => b.data.clean === true || b.data.clean === false);
  const last = books.at(-1);
  return {
    entries,
    purchases,
    waiting,
    retiredCount: retired.size,
    clean: decided.filter((b) => b.data.clean === true).length,
    decided: decided.length,
    today: last ? { capUSD: str(last.data.capUSD) ?? "0", remainingUSD: str(last.data.remainingUSD) ?? "0", day: str(last.data.day) ?? "" } : undefined,
  };
}
