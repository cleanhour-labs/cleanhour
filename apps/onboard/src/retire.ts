// Retire a buyer agent (owner only). It stops trading at the next hour. On the owner-funded network its spending must
// already be stopped (allowance 0, signed by the owner in their wallet), then whatever HBAR the agent account has left
// goes back to the owner's own account from the agent's record: never to an account named in the request. Test-money
// agents are only retired.
import { AccountId, Hbar, TransferTransaction } from "@hiero-ledger/sdk";
import { agentKey, audit, loadAgent, makeClient, mirror, saveAgent, usdToken, type AgentRecord } from "@cleanhour/hedera";
import { receiptOf } from "./owner-join.ts";

export class RetireError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Left on the agent account to pay for its own refund transfer and last audit entry. */
export const FEE_RESERVE_TINYBAR = 10_000_000n; // 0.1 HBAR

/** What a retirement does, decided without touching the network. Pure. */
export function retirePlan(
  r: AgentRecord | null,
  owner: string,
  ledger: { remainingAllowanceUnits: bigint; agentTinybar: bigint },
): { refundTinybar: bigint; to: string | null; already: boolean } {
  if (!r || r.role !== "buyer") throw new RetireError(404, "no such agent");
  if (r.owner !== owner) throw new RetireError(403, "only the agent's owner can retire it");
  if (r.status === "retired") return { refundTinybar: 0n, to: null, already: true };
  if (r.custody !== "owner") return { refundTinybar: 0n, to: null, already: false }; // test money: just stop it
  if (ledger.remainingAllowanceUnits > 0n) throw new RetireError(409, "stop its spending first (Spending limit → Stop spending, signed in your wallet), then retire it");
  const to = r.accounts.treasury ?? null; // the owner's own account, recorded at sign-up
  const refund = ledger.agentTinybar > FEE_RESERVE_TINYBAR ? ledger.agentTinybar - FEE_RESERVE_TINYBAR : 0n;
  return { refundTinybar: to ? refund : 0n, to, already: false };
}

/** The agent's account: from the record, or (for a sign-up that never finished) from its create transaction. */
async function agentAccount(r: AgentRecord): Promise<string | null> {
  if (r.accounts.buyer) return r.accounts.buyer;
  const pending = r.txs?.createPending ?? r.txs?.create;
  if (!pending) return null;
  const rc = await receiptOf(pending).catch(() => null);
  return rc?.status === "SUCCESS" && rc.accountId ? rc.accountId : null;
}

const busy = new Set<string>();

export async function retireAgent(name: string, owner: string, log: (s: string) => void = console.log) {
  if (busy.has(name)) throw new RetireError(409, "already being retired");
  busy.add(name);
  try {
    const r = loadAgent(name);
    const buyer = r ? await agentAccount(r) : null;
    let remaining = 0n;
    let tinybar = 0n;
    if (r && r.custody === "owner" && buyer) {
      if (r.accounts.treasury) remaining = (await mirror.allowance(r.accounts.treasury, buyer, usdToken())).remaining;
      const a = await mirror.get<{ balance?: { balance?: number } }>(`/accounts/${buyer}`);
      tinybar = BigInt(a?.balance?.balance ?? 0);
    }
    const plan = retirePlan(r, owner, { remainingAllowanceUnits: remaining, agentTinybar: tinybar });
    if (plan.already) return { ok: true, already: true };
    const rec = r!;
    let refundTx: string | undefined;
    if (plan.refundTinybar > 0n && plan.to && buyer) {
      const key = agentKey(name, "buyer");
      const id = AccountId.fromString(buyer);
      const client = makeClient(id, key);
      const amount = Hbar.fromTinybars(plan.refundTinybar.toString());
      const resp = await new TransferTransaction().addHbarTransfer(id, amount.negated()).addHbarTransfer(plan.to, amount).setTransactionMemo(`retire ${name}: refund`).execute(client);
      await resp.getReceipt(client);
      refundTx = resp.transactionId.toString();
      log(`  ${name} retired: refunded ${amount.toString()} to ${plan.to} (${refundTx})`);
      if (rec.auditTopic) {
        await audit(rec.auditTopic, { role: "buyer", id, key, client }, name, "agent.retired", `retired:${name}`, { refundHbar: amount.toBigNumber().toString(), to: plan.to, tx: refundTx }).catch((e) =>
          log(`  ${name} retire audit failed: ${(e as Error).message}`),
        );
      }
    }
    rec.status = "retired";
    saveAgent(rec);
    return { ok: true, refundHbar: refundTx ? Hbar.fromTinybars(plan.refundTinybar.toString()).toBigNumber().toString() : "0", to: plan.to, tx: refundTx };
  } finally {
    busy.delete(name);
  }
}
