import { AccountId, Client, PrivateKey } from "@hiero-ledger/sdk";
import { cfg, envKey } from "./config.ts";
import { loadState, type AgentRole } from "./state.ts";
import { currentAgent } from "./agent-context.ts";

export interface Party {
  role: string;
  id: AccountId;
  key: PrivateKey;
  client: Client;
}

const clients: Client[] = [];
const cache = new Map<string, Party>();

export function makeClient(id: AccountId, key: PrivateKey): Client {
  const c = Client.forName(cfg.hederaNetwork).setOperator(id, key);
  c.setRequestTimeout(15_000);
  c.setMaxAttempts(3);
  clients.push(c);
  return c;
}

export function closeAll() {
  for (const c of clients.splice(0)) c.close();
  cache.clear();
}

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} missing from .env (run scripts/setup.ts)`);
  return v;
}

/** DER strings carry their key type; a bare hex key is taken as ECDSA (as the portal issues them). */
function parseKey(s: string): PrivateKey {
  return s.startsWith("30") && s.length > 64 ? PrivateKey.fromStringDer(s) : PrivateKey.fromStringECDSA(s);
}

/** Funder + setup fee payer. No market role. Env names come from cfg (each network has its own operator). */
export function operator(): Party {
  const hit = cache.get("operator");
  if (hit) return hit;
  const id = AccountId.fromString(need(`${cfg.operatorEnv}_ID`));
  const key = parseKey(need(`${cfg.operatorEnv}_KEY`));
  const p = { role: "operator", id, key, client: makeClient(id, key) };
  cache.set("operator", p);
  return p;
}

export function keyFor(role: AgentRole | "human"): PrivateKey {
  const a = currentAgent();
  if (a?.role === "seller" && role === "seller") return a.keys.seller;
  if (a && a.role !== "seller" && role === "buyer") return a.keys.buyer;
  if (a && a.role !== "seller" && role === "treasury") {
    if (!a.keys.treasury) throw new Error(`${a.name}: the treasury is the owner's own account; its key is never on this server`);
    return a.keys.treasury;
  }
  if (a && a.role !== "seller" && role === "human") throw new Error(`${a.name}: the second vault key is the owner's wallet; it is never on this server`);
  return envKeyFor(role);
}

/** The fleet's own key from .env, ignoring any agent context (e.g. the market topic's submit key). */
export function envKeyFor(role: AgentRole | "human"): PrivateKey {
  return PrivateKey.fromStringDer(need(envKey(role)));
}

export function party(role: AgentRole): Party {
  const a = currentAgent();
  const own = a?.role === "seller" ? role === "seller" : !!a && (role === "buyer" || role === "treasury");
  const cacheKey = own ? `${a!.name}:${role}` : role;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const idStr = loadState().accounts[role];
  if (!idStr) throw new Error(`no ${role} account in state (run scripts/setup.ts)`);
  const id = AccountId.fromString(idStr);
  const key = keyFor(role);
  const p = { role, id, key, client: makeClient(id, key) };
  cache.set(cacheKey, p);
  return p;
}

export function vaultId(): AccountId {
  const v = loadState().accounts.vault;
  if (!v) throw new Error("no vault account in state (run scripts/setup.ts)");
  return AccountId.fromString(v);
}

export function usdToken(): string {
  const t = cfg.usdToken ?? loadState().usdToken;
  if (!t) throw new Error("no USD token (run scripts/setup.ts)");
  return t;
}

export function collection(): string {
  const t = loadState().collection;
  if (!t) throw new Error("no certificate collection (run scripts/setup.ts)");
  return t;
}

export function statusOf(e: unknown): string | undefined {
  const s = (e as { status?: { toString(): string } })?.status;
  return s ? s.toString() : undefined;
}
