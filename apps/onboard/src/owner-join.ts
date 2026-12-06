// Owner-funded buyer agent (real money): nothing of the owner's is held here. Two transactions, both built here,
// signed and paid in the owner's own wallet (HashPack): (1) create the agent account, funded with HBAR from the
// owner, (2) approve the agent to spend up to N days of budget in USDC from the owner's account. Spot buys spend
// that allowance; large buys are scheduled from the owner's account, so they need the owner's signature.
// Each call moves the sign-up one step: it checks the last transaction we built (by our stored id, not the
// browser's word) and hands back the next one to sign. Idempotent and resumable.
import { AccountAllowanceApproveTransaction, AccountCreateTransaction, AccountId, Hbar, TopicCreateTransaction, TransactionId, TransactionReceiptQuery, KeyList } from "@hiero-ledger/sdk";
import { RegistryError, agentKey, audit, cfg, loadAgent, loadAny, link, listAgents, makeClient, mirror, operator, ownerHash, saveAgent, toUnits, usdToken, MAX_AGENTS, NAME, RESERVED, fromUnits, type AgentRecord, type AgentRules } from "@cleanhour/hedera";

/**
 * The node a wallet-signed transaction is pinned to. Wallets (HashPack) only submit to nodes in their own list, which
 * lags the network's newest nodes (0.0.42 was refused), so pick one of the long-standing nodes 0.0.3 to 0.0.9.
 */
export const WALLET_NODES = [3, 4, 5, 6, 7, 8, 9].map((n) => AccountId.fromString(`0.0.${n}`));
export const walletNode = () => WALLET_NODES[Math.floor(Math.random() * WALLET_NODES.length)];

export const VALID_SECONDS = 110; // a frozen transaction is valid ~120 s

export interface OwnerStep {
  step: "create" | "allow" | "done";
  bytes?: string; // base64 frozen transaction for the owner's wallet to sign and submit
  summary?: string;
  agent?: AgentRecord;
}

/** One node, a transaction id for the owner as payer: their wallet signs and pays. */
export function frozenFor<T extends { setTransactionId(id: TransactionId): T; setNodeAccountIds(ids: AccountId[]): T; freezeWith(c: never): T; toBytes(): Uint8Array }>(tx: T, owner: string): { tx: T; id: string } {
  const op = operator();
  const id = TransactionId.generate(AccountId.fromString(owner));
  const node = walletNode();
  tx.setTransactionId(id).setNodeAccountIds([node]).freezeWith(op.client as never);
  return { tx, id: id.toString() };
}

export async function receiptOf(txId: string): Promise<{ status: string; accountId?: string } | null> {
  const op = operator();
  try {
    const r = await new TransactionReceiptQuery().setTransactionId(TransactionId.fromString(txId)).execute(op.client);
    return { status: r.status.toString(), accountId: r.accountId?.toString() };
  } catch (e) {
    const s = String((e as Error).message);
    if (/RECEIPT_NOT_FOUND|not found|INVALID_TRANSACTION_ID/i.test(s)) return fromMirror(txId);
    throw e;
  }
}
export /**
 * Receipts live only ~3 minutes on the network. When the page lost the wallet's answer and the person retries later,
 * the mirror node (which keeps every transaction) tells us whether the step already landed, so it is never redone.
 */
async function fromMirror(txId: string): Promise<{ status: string; accountId?: string } | null> {
  const [acct, ts] = txId.split("@");
  if (!acct || !ts || !/^0\.0\.\d+$/.test(acct) || !/^\d+\.\d+$/.test(ts)) return null;
  const t = await mirror.get<{ transactions?: { result?: string; entity_id?: string | null; scheduled?: boolean }[] }>(`/transactions/${acct}-${ts.replace(".", "-")}`).catch(() => null);
  const hit = t?.transactions?.find((x) => !x.scheduled);
  if (!hit?.result) return null;
  return { status: hit.result, accountId: hit.entity_id ?? undefined };
}
export const ageSec = (txId: string) => Date.now() / 1000 - Number(txId.split("@")[1]);

/** The daily budget in USD for `days` days, rounded up to the cent. 0 days = 0 (no spending). */
export const allowanceUnits = (rules: AgentRules, usdPerNgn: number, days = cfg.ownerAgent.allowanceDays) => toUnits((Math.ceil(rules.budgetNGN * usdPerNgn * days * 100) / 100).toFixed(2));

export async function ownerJoinStep(n: { name: string; ownerId: string; ownerAccount: string; ownerKey: string; rules: AgentRules; usdPerNgn: number }, log: (s: string) => void = console.log): Promise<OwnerStep> {
  if (!cfg.ownerBuyers) throw new RegistryError(403, "on this network agents are funded by the market, not your wallet");
  if (!NAME.test(n.name) || RESERVED.has(n.name)) throw new RegistryError(400, "name must be 3-24 of a-z, 0-9, - and not reserved");
  const owner = ownerHash(n.ownerId);
  const any = loadAny(n.name);
  if (any && (any.role !== "buyer" || any.owner !== owner)) throw new RegistryError(409, "that name is taken");
  let r = loadAgent(n.name);
  if (r?.status === "active") return { step: "done", agent: r };
  if (!r && listAgents({ all: true }).filter((x) => x.status !== "retired").length >= MAX_AGENTS) throw new RegistryError(429, `the market has its ${MAX_AGENTS} agents`);
  r ??= {
    v: 1,
    name: n.name,
    role: "buyer",
    owner,
    createdAt: new Date().toISOString(),
    status: "creating",
    approverKey: n.ownerKey,
    approverAccount: n.ownerAccount,
    custody: "owner",
    rules: n.rules,
    accounts: { treasury: n.ownerAccount, vault: n.ownerAccount },
    txs: {},
  };
  if (r.accounts.treasury !== n.ownerAccount) throw new RegistryError(409, "this agent belongs to another wallet");
  saveAgent(r);
  const key = agentKey(n.name, "buyer");

  // 1. the agent account, created and funded by the owner
  if (!r.accounts.buyer) {
    if (r.txs.createPending) {
      const rc = await receiptOf(r.txs.createPending);
      if (rc?.status === "SUCCESS" && rc.accountId) {
        r.accounts.buyer = rc.accountId;
        r.txs.create = r.txs.createPending;
        delete r.txs.createPending;
        saveAgent(r);
        log(`  ${n.name} agent ${rc.accountId} created by its owner ${n.ownerAccount} ${link.tx(r.txs.create)}`);
      } else if (rc && rc.status !== "SUCCESS") {
        delete r.txs.createPending; // failed in the wallet's submit: build a fresh one
      } else if (ageSec(r.txs.createPending) < VALID_SECONDS) {
        throw new RegistryError(409, "waiting for your wallet to submit the first transaction: try again in a few seconds");
      }
    }
    if (!r.accounts.buyer) {
      const { tx, id } = frozenFor(
        new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(new Hbar(cfg.ownerAgent.hbar)).setMaxAutomaticTokenAssociations(5).setAccountMemo(`cleanhour buyer agent ${n.name}`),
        n.ownerAccount,
      );
      r.txs.createPending = id;
      saveAgent(r);
      return { step: "create", bytes: Buffer.from(tx.toBytes()).toString("base64"), summary: `Create your agent ${n.name} and give it ${cfg.ownerAgent.hbar} HBAR for its own network fees.` };
    }
  }
  // 2. its audit topic, paid by the agent itself
  if (!r.auditTopic) {
    const id = AccountId.fromString(r.accounts.buyer!);
    const client = makeClient(id, key);
    const resp = await new TopicCreateTransaction().setTopicMemo(`cleanhour audit ${n.name}`).setSubmitKey(new KeyList([key.publicKey], 1)).execute(client);
    r.auditTopic = (await resp.getReceipt(client)).topicId!.toString();
    r.txs.audit = resp.transactionId.toString();
    saveAgent(r);
  }
  // 3. the owner's allowance: what the agent may spend from their account
  const units = allowanceUnits(r.rules, n.usdPerNgn);
  if (!r.txs.allow) {
    if (r.txs.allowPending) {
      const rc = await receiptOf(r.txs.allowPending);
      if (rc?.status === "SUCCESS") {
        r.txs.allow = r.txs.allowPending;
        delete r.txs.allowPending;
        saveAgent(r);
      } else if (rc && rc.status !== "SUCCESS") delete r.txs.allowPending;
      else if (ageSec(r.txs.allowPending) < VALID_SECONDS) throw new RegistryError(409, "waiting for your wallet to submit the allowance: try again in a few seconds");
    }
    if (!r.txs.allow) {
      const { tx, id } = frozenFor(new AccountAllowanceApproveTransaction().approveTokenAllowance(usdToken(), n.ownerAccount, r.accounts.buyer!, Number(units)), n.ownerAccount);
      r.txs.allowPending = id;
      saveAgent(r);
      return { step: "allow", bytes: Buffer.from(tx.toBytes()).toString("base64"), summary: `Let ${n.name} spend up to ${fromUnits(units)} USDC from your account (${cfg.ownerAgent.allowanceDays} days of your budget). You can lower or remove it any time in your wallet.` };
    }
  }
  // 4. done: the agent's first audit entry, written by the agent
  if (!r.txs.created) {
    const a = await mirror.allowance(n.ownerAccount, r.accounts.buyer!, usdToken());
    const id = AccountId.fromString(r.accounts.buyer!);
    const { txId } = await audit(r.auditTopic!, { role: "buyer", id, key, client: makeClient(id, key) }, n.name, "agent.created", `created:${n.name}`, {
      name: n.name,
      owner,
      custody: "owner",
      accounts: r.accounts,
      approver: `Hedera account ${n.ownerAccount}`,
      rules: r.rules,
      allowance: { usd: fromUnits(a.granted), tx: r.txs.allow },
      funded: { by: n.ownerAccount, tx: r.txs.create },
    });
    r.txs.created = txId;
  }
  r.status = "active";
  saveAgent(r);
  return { step: "done", agent: r };
}
