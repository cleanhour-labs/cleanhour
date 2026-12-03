// The buyer's budget: dc-lagos-treasury's allowance to the buyer agent, plus the 2-of-2 vault's balance.
import { AccountAllowanceApproveTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { cfg } from "./config.ts";
import { party, usdToken, vaultId } from "./client.ts";
import { allowance, tokenBalance, waitFor } from "./mirror.ts";
import { audit } from "./audit.ts";
import { auditTopic } from "./sale.ts";
import { fromUnits, toUnits } from "./money.ts";

export const needsApproval = (priceUnits: bigint) => priceUnits > toUnits(cfg.approvalThresholdUSD);

/** Set (not add) the buyer agent's allowance. Waits until the mirror shows it, so later pre-checks read the new cap. */
export async function setBudget(amountUSD: string): Promise<string> {
  const treasury = party("treasury");
  const buyer = party("buyer");
  const usd = usdToken();
  const units = toUnits(amountUSD);
  const resp = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(usd, treasury.id, buyer.id, units)
    .execute(treasury.client);
  await resp.getReceipt(treasury.client);
  const txId = resp.transactionId.toString();
  await waitFor(() => allowance(treasury.id.toString(), buyer.id.toString(), usd), (a) => a.granted === units && a.remaining === units);
  await audit(auditTopic("buyer"), treasury, "dc-lagos-treasury", "budget.set", `budget:${txId}`, { allowance: amountUSD, tx: txId });
  return txId;
}

/** Make sure the vault holds at least `minUnits`; tops up from the treasury with an explicit, audited transfer. */
export async function topUpVault(minUnits: bigint): Promise<string | null> {
  const treasury = party("treasury");
  const usd = usdToken();
  const vault = vaultId().toString();
  const bal = await tokenBalance(vault, usd);
  if (bal >= minUnits) return null;
  const topUp = toUnits(cfg.vaultTopUpUSD);
  const amount = topUp > minUnits - bal ? topUp : minUnits - bal;
  const resp = await new TransferTransaction()
    .addTokenTransfer(usd, treasury.id, -amount)
    .addTokenTransfer(usd, vault, amount)
    .setTransactionMemo("fund dc-lagos vault")
    .execute(treasury.client);
  await resp.getReceipt(treasury.client);
  const txId = resp.transactionId.toString();
  await waitFor(() => tokenBalance(vault, usd), (b) => b >= minUnits);
  await audit(auditTopic("buyer"), treasury, "dc-lagos-treasury", "vault.fund", `vault:${txId}`, { amount: fromUnits(amount), tx: txId });
  return txId;
}

export async function budgetView() {
  const treasury = party("treasury");
  const buyer = party("buyer");
  const usd = usdToken();
  const a = await allowance(treasury.id.toString(), buyer.id.toString(), usd);
  const vault = await tokenBalance(vaultId().toString(), usd);
  return {
    allowanceRemaining: fromUnits(a.remaining),
    allowanceGranted: fromUnits(a.granted),
    vault: fromUnits(vault),
    total: fromUnits(a.remaining + vault),
  };
}
