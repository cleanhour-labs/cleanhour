// The buyer's budget: dc-lagos-treasury's allowance to the buyer agent, plus the 2-of-2 vault's balance.
import { kit, kitAmount } from "./agentkit.ts";
import { cfg } from "./config.ts";
import { loadState } from "./state.ts";
import { currentBuyer } from "./agent-context.ts";

const who = () => currentBuyer()?.name ?? "dc-lagos";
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
  // Hedera Agent Kit tool (audited to the buyer's topic by the kit's HcsAuditTrailHook).
  const txId = await kit(treasury, "approve_token_allowance_tool", {
    ownerAccountId: treasury.id.toString(),
    spenderAccountId: buyer.id.toString(),
    tokenApprovals: [{ tokenId: usd, amount: kitAmount(units) }],
    transactionMemo: `${who()} daily budget`,
  }, auditTopic("buyer"));
  await waitFor(() => allowance(treasury.id.toString(), buyer.id.toString(), usd), (a) => a.granted === units && a.remaining === units);
  await audit(auditTopic("buyer"), treasury, `${who()}-treasury`, "budget.set", `budget:${txId}`, { allowance: amountUSD, tx: txId });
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
  const txId = await kit(treasury, "transfer_fungible_token_tool", {
    tokenId: usd,
    senderAccountId: treasury.id.toString(),
    transfers: [{ accountId: vault, amount: kitAmount(amount) }],
    transactionMemo: `fund ${who()} vault`,
  }, auditTopic("buyer"));
  await waitFor(() => tokenBalance(vault, usd), (b) => b >= minUnits);
  await audit(auditTopic("buyer"), treasury, `${who()}-treasury`, "vault.fund", `vault:${txId}`, { amount: fromUnits(amount), tx: txId });
  return txId;
}

export async function budgetView() {
  // Ids only: with an owner-funded agent the treasury is the owner's account and no key for it exists here.
  const treasury = loadState().accounts.treasury!;
  const buyer = party("buyer");
  const usd = usdToken();
  const a = await allowance(treasury, buyer.id.toString(), usd);
  const vault = await tokenBalance(vaultId().toString(), usd);
  return {
    allowanceRemaining: fromUnits(a.remaining),
    allowanceGranted: fromUnits(a.granted),
    vault: fromUnits(vault),
    total: fromUnits(a.remaining + vault),
  };
}
