import { AccountId, Client, PrivateKey } from "@hiero-ledger/sdk";
import { cfg, envKey } from "./config.ts";
import { loadState, type AgentRole } from "./state.ts";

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

/** Funder + setup fee payer. No market role. */
export function operator(): Party {
  const hit = cache.get("operator");
  if (hit) return hit;
  const id = AccountId.fromString(need("HEDERA_OPERATOR_ID"));
  const key = PrivateKey.fromStringECDSA(need("HEDERA_OPERATOR_KEY"));
  const p = { role: "operator", id, key, client: makeClient(id, key) };
  cache.set("operator", p);
  return p;
}

export function keyFor(role: AgentRole | "human"): PrivateKey {
  return PrivateKey.fromStringDer(need(envKey(role)));
}

export function party(role: AgentRole): Party {
  const hit = cache.get(role);
  if (hit) return hit;
  const idStr = loadState().accounts[role];
  if (!idStr) throw new Error(`no ${role} account in state (run scripts/setup.ts)`);
  const id = AccountId.fromString(idStr);
  const key = keyFor(role);
  const p = { role, id, key, client: makeClient(id, key) };
  cache.set(role, p);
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
