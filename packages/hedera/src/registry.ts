// Signed-up buyer agents (only where cfg.signupOpen). One JSON record per agent in state/<net>/agents/<name>.json (public ids, rules,
// owner hash) and its two keys in state/<net>/agents/keys/<name>.<role>.key (0600, never logged or sent anywhere).
// Creating an agent is idempotent by name and resumable: each step is saved before the next, so a crash or a
// repeated request never makes a second account. The owner's wallet key is only a public key.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AccountCreateTransaction, AccountId, Hbar, KeyList, PrivateKey, PublicKey, TopicCreateTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { ROOT, cfg, link } from "./config.ts";
import { makeClient, operator, usdToken } from "./client.ts";
import { audit } from "./audit.ts";
import { toUnits } from "./money.ts";
import type { BuyerContext, AgentRules } from "./agent-context.ts";

export const NAME = /^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/; // 3-24 chars
export const RESERVED = new Set(["issuer", "seller", "buyer", "treasury", "vault", "battery", "battery-sim", "facilitator", "dc-lagos", "roof-lagos", "solar-sim", "wind-sim", "admin", "cleanhour", "test", "market", "operator", "api", "www", "new", "fleet", "join", "me"]);
export const MAX_AGENTS = 10;
/** Operator funding per agent (test money). The API also caps sign-ups per hour/day, so this bounds HBAR spend. */
export const FUNDING = { buyerHbar: 20, treasuryHbar: 3, vaultHbar: 1, budgetDays: 3, maxUSD: 60 };

export interface AgentRecord {
  v: 1;
  name: string;
  role: "buyer";
  owner: string; // sha256 of the Privy user id: lets the owner find their agents without publishing who they are
  createdAt: string;
  status: "creating" | "active" | "retired";
  approverKey: string; // owner's wallet public key, compressed ECDSA hex
  /** Set when the approver is the owner's own Hedera account (e.g. HashPack): it signs approvals natively. */
  approverAccount?: string;
  /** "owner": the owner's own account is treasury and vault (no key here); default "server" (test money). */
  custody?: "server" | "owner";
  rules: AgentRules;
  accounts: Partial<{ buyer: string; treasury: string; vault: string }>;
  auditTopic?: string;
  fundedUSD?: string;
  txs: Record<string, string>;
  ens?: { status: "pending" | "done" | "failed"; name?: string; resolver?: string; error?: string; txs?: Record<string, string> };
  /** Owner custody: the last spending limit the owner set from the site, and one waiting for their wallet. */
  allowance?: { usd: string; days: number; tx: string; at: string; pending?: { tx: string; usd: string; days: number } };
}

const dir = () => path.join(ROOT, "state", cfg.network, "agents");
const keyDir = () => path.join(dir(), "keys");
const recFile = (name: string) => path.join(dir(), `${name}.json`);
const keyFile = (name: string, role: "buyer" | "treasury") => path.join(keyDir(), `${name}.${role}.key`);

export const ownerHash = (privyUserId: string) => crypto.createHash("sha256").update(`cleanhour:${privyUserId}`).digest("hex").slice(0, 32);

/** Any record by name (buyer or plant): names are unique across both. */
export function loadAny(name: string): { role: string; owner: string; status: string } | null {
  if (!NAME.test(name)) return null;
  const f = recFile(name);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}
export function loadAgent(name: string): AgentRecord | null {
  const r = loadAny(name);
  return r?.role === "buyer" ? (r as AgentRecord) : null;
}
export function saveAgent(r: AgentRecord) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = `${recFile(r.name)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(r, null, 2)}\n`);
  fs.renameSync(tmp, recFile(r.name));
}

export function listAgents(opts: { all?: boolean } = {}): AgentRecord[] {
  if (!fs.existsSync(dir())) return [];
  return fs
    .readdirSync(dir())
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir(), f), "utf8")) as AgentRecord | { role: "seller" })
    .filter((r): r is AgentRecord => r.role === "buyer")
    .filter((r) => opts.all || r.status === "active")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function agentKey(name: string, role: "buyer" | "treasury"): PrivateKey {
  const f = keyFile(name, role);
  if (fs.existsSync(f)) return PrivateKey.fromStringDer(fs.readFileSync(f, "utf8").trim());
  fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
  const k = PrivateKey.generateECDSA();
  fs.writeFileSync(f, k.toStringDer(), { mode: 0o600, flag: "wx" }); // wx: never overwrite an existing key
  return k;
}

/** The runner's view of an active agent. */
export function agentContext(r: AgentRecord): BuyerContext {
  const { buyer, treasury, vault } = r.accounts;
  if (r.status !== "active" || !buyer || !treasury || !vault || !r.auditTopic) throw new Error(`${r.name} is not fully created`);
  return {
    name: r.name,
    accounts: { buyer, treasury, vault },
    keys: r.custody === "owner" ? { buyer: agentKey(r.name, "buyer") } : { buyer: agentKey(r.name, "buyer"), treasury: agentKey(r.name, "treasury") },
    custody: r.custody ?? "server",
    auditTopic: r.auditTopic,
    approverKey: r.approverKey,
    rules: r.rules,
  };
}

export interface NewBuyer {
  name: string;
  ownerId: string; // Privy user id (hashed before storing)
  approverKey: string; // compressed ECDSA public key hex: recovered from the owner's signature, or their account's key
  approverAccount?: string; // the owner's Hedera account whose key that is (HashPack), if any
  rules: AgentRules;
  usdPerNgn: number; // for sizing the test-USD deposit only
}

export class RegistryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Create (or resume, or return) a buyer agent. Only where sign-up is open. */
export async function createBuyerAgent(n: NewBuyer, log: (s: string) => void = console.log): Promise<AgentRecord> {
  if (!cfg.signupOpen) throw new RegistryError(403, "sign-up is closed on this network");
  if (!NAME.test(n.name) || RESERVED.has(n.name)) throw new RegistryError(400, "name must be 3-24 of a-z, 0-9, - and not reserved");
  const owner = ownerHash(n.ownerId);
  const any = loadAny(n.name);
  if (any && (any.role !== "buyer" || any.owner !== owner)) throw new RegistryError(409, "that name is taken");
  let r = loadAgent(n.name);
  if (r?.status === "active") return r; // idempotent: a repeat returns the existing agent
  if (!r && listAgents({ all: true }).filter((x) => x.status !== "retired").length >= MAX_AGENTS) throw new RegistryError(429, `the market is full (${MAX_AGENTS} agents)`);
  const userKey = PublicKey.fromStringECDSA(n.approverKey);
  r ??= { v: 1, name: n.name, role: "buyer", owner, createdAt: new Date().toISOString(), status: "creating", approverKey: n.approverKey, ...(n.approverAccount ? { approverAccount: n.approverAccount } : {}), rules: n.rules, accounts: {}, txs: {} };
  saveAgent(r);

  const op = operator();
  const buyerKey = agentKey(n.name, "buyer");
  const treasuryKey = agentKey(n.name, "treasury");
  const create = async (step: "buyer" | "treasury" | "vault", key: PublicKey | KeyList, hbar: number, memo: string) => {
    if (r!.accounts[step]) return;
    const resp = await new AccountCreateTransaction().setKeyWithoutAlias(key).setInitialBalance(new Hbar(hbar)).setMaxAutomaticTokenAssociations(5).setAccountMemo(memo).execute(op.client);
    r!.accounts[step] = (await resp.getReceipt(op.client)).accountId!.toString();
    r!.txs[step] = resp.transactionId.toString();
    saveAgent(r!);
    log(`  ${n.name} ${step}: ${r!.accounts[step]} ${link.tx(r!.txs[step])}`);
  };
  await create("buyer", buyerKey.publicKey, FUNDING.buyerHbar, `cleanhour buyer agent ${n.name}`);
  await create("treasury", treasuryKey.publicKey, FUNDING.treasuryHbar, `cleanhour ${n.name} treasury`);
  await create("vault", new KeyList([buyerKey.publicKey, userKey], 2), FUNDING.vaultHbar, `cleanhour ${n.name} vault (2-of-2 agent + owner wallet)`);
  if (!r.auditTopic) {
    const resp = await new TopicCreateTransaction().setTopicMemo(`cleanhour audit ${n.name}`).setSubmitKey(new KeyList([buyerKey.publicKey, treasuryKey.publicKey], 1)).execute(op.client);
    r.auditTopic = (await resp.getReceipt(op.client)).topicId!.toString();
    r.txs.audit = resp.transactionId.toString();
    saveAgent(r);
    log(`  ${n.name} audit topic: ${r.auditTopic} ${link.topic(r.auditTopic)}`);
  }
  if (!r.txs.fund) {
    // Test USD (no value) for a few days of the chosen budget, into the treasury the agent spends from.
    const usdAmount = Math.min(FUNDING.maxUSD, Math.ceil(n.rules.budgetNGN * n.usdPerNgn * FUNDING.budgetDays * 100) / 100);
    const units = toUnits(usdAmount.toFixed(2));
    const resp = await new TransferTransaction()
      .addTokenTransfer(usdToken(), op.id, -units)
      .addTokenTransfer(usdToken(), r.accounts.treasury!, units)
      .setTransactionMemo(`fund ${n.name} treasury`)
      .execute(op.client);
    await resp.getReceipt(op.client);
    r.txs.fund = resp.transactionId.toString();
    r.fundedUSD = usdAmount.toFixed(2);
    saveAgent(r);
    log(`  ${n.name} funded ${r.fundedUSD} test USD ${link.tx(r.txs.fund)}`);
  }
  if (!r.txs.created) {
    // The agent's first audit entry, written by the agent itself (the topic's submit key is the agent's).
    const id = AccountId.fromString(r.accounts.buyer!);
    const { txId } = await audit(r.auditTopic, { role: "buyer", id, key: buyerKey, client: makeClient(id, buyerKey) }, n.name, "agent.created", `created:${n.name}`, {
      name: n.name,
      owner,
      accounts: r.accounts,
      approver: n.approverAccount ? `Hedera account ${n.approverAccount}` : `wallet key ${n.approverKey}`,
      rules: n.rules,
      funded: { usd: r.fundedUSD, tx: r.txs.fund },
    });
    r.txs.created = txId;
  }
  r.status = "active";
  saveAgent(r);
  return r;
}
