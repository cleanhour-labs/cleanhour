// A plant owner takes the plant's earnings out: the plant seller's USD token balance, minus a small reserve that
// stays behind for its issuance fees, sent to the owner's OWN Hedera account (the HashPack wallet Privy saw them sign
// in with). Never to an account typed in the request. HBAR stays: it pays the plant's hourly network fees.
import { AccountId, TransferTransaction } from "@hiero-ledger/sdk";
import { audit, cfg, fromUnits, link, makeClient, mirror, plantKey, toUnits, usdToken, type PlantRecord } from "@cleanhour/hedera";

export class WithdrawError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** What stays on the plant for its fees: the same amount it was funded with at sign-up (network config). */
export const feeReserve = () => toUnits(cfg.plantFunding.usd);

/** Balance minus the reserve, never negative. */
export const withdrawable = (balance: bigint, reserve = feeReserve()) => (balance > reserve ? balance - reserve : 0n);

/** "0.480000" -> "0.48" (at least 2 decimals). */
export const shortUsd = (units: bigint) => fromUnits(units).replace(/(\.\d\d\d*?)0+$/, "$1");

/** Only a signed-up plant, active, of this owner. Fleet plants (ours) are read-only: never withdrawn here. */
export function ownedPlant(name: string, plant: PlantRecord | null, owner: string): PlantRecord & { accounts: { seller: string }; auditTopic: string } {
  if (name in cfg.plants) throw new WithdrawError(403, "this plant is operated by Cleanhour: its earnings are not withdrawn here");
  if (!plant || plant.status !== "active") throw new WithdrawError(404, "no such plant");
  if (plant.owner !== owner) throw new WithdrawError(403, "only the plant's owner can withdraw");
  if (!plant.accounts.seller || !plant.auditTopic) throw new WithdrawError(409, "the plant is not fully set up yet");
  return plant as PlantRecord & { accounts: { seller: string }; auditTopic: string };
}

/**
 * Which of the person's own wallets to pay. Only `wallet` is read from the request, and it must be one Privy
 * says they signed in with; any account id in the request (to, account, ...) is ignored.
 */
export function destinationWallets(linked: string[], body: unknown): string[] {
  const w = (body ?? {}) as { wallet?: unknown };
  if (w.wallet === undefined || w.wallet === null || w.wallet === "") return linked;
  const want = typeof w.wallet === "string" ? w.wallet.toLowerCase() : "";
  if (!linked.includes(want)) throw new WithdrawError(403, "that wallet is not one you signed in with");
  return [want];
}

const NO_WALLET = "connect the HashPack wallet you signed up with to withdraw";

/** The first of those wallets with a Hedera account whose key is that wallet's own. */
export async function ownAccount(wallets: string[], accountFor: (addr: string) => Promise<{ account: string } | null>): Promise<string> {
  for (const w of wallets) {
    const a = await accountFor(w);
    if (a) return a.account;
  }
  throw new WithdrawError(400, NO_WALLET);
}

/** Can `account` receive the token? Associated, or has automatic association slots. */
async function canReceive(account: string, token: string): Promise<boolean> {
  const t = await mirror.get<{ tokens: unknown[] }>(`/accounts/${account}/tokens?token.id=${token}`);
  if (t?.tokens?.length) return true;
  const a = await mirror.get<{ max_automatic_token_associations?: number }>(`/accounts/${account}`);
  const slots = a?.max_automatic_token_associations ?? 0;
  return slots === -1 || slots > 0;
}

export interface WithdrawPreview {
  available: string;
  kept: string;
  to: string;
  units: bigint;
  balance: bigint;
}

export async function preview(plant: { accounts: { seller: string } }, to: string): Promise<WithdrawPreview> {
  const balance = await mirror.tokenBalance(plant.accounts.seller, usdToken());
  const units = withdrawable(balance);
  return { available: shortUsd(units), kept: shortUsd(balance < feeReserve() ? balance : feeReserve()), to, units, balance };
}

// One withdrawal per plant at a time (one API process).
const busy = new Set<string>();

export async function withdraw(plant: PlantRecord & { accounts: { seller: string }; auditTopic: string }, to: string, log: (s: string) => void = console.log) {
  if (busy.has(plant.name)) throw new WithdrawError(409, "a withdrawal is already being sent: wait a few seconds");
  busy.add(plant.name);
  try {
    const p = await preview(plant, to);
    if (p.units <= 0n) throw new WithdrawError(400, `nothing to withdraw yet (${shortUsd(feeReserve())} kept for fees)`);
    const token = usdToken();
    if (!(await canReceive(to, token))) throw new WithdrawError(400, `your account ${to} can't receive this token yet: associate token ${token} in HashPack, then try again`);
    const id = AccountId.fromString(plant.accounts.seller);
    const key = plantKey(plant.name);
    const client = makeClient(id, key);
    let tx: string;
    try {
      const resp = await new TransferTransaction().addTokenTransfer(token, id, -p.units).addTokenTransfer(token, to, p.units).setTransactionMemo(`withdraw ${plant.name}`).execute(client);
      tx = resp.transactionId.toString();
      await resp.getReceipt(client);
    } catch (e) {
      const m = String((e as Error).message);
      if (/TOKEN_NOT_ASSOCIATED/.test(m)) throw new WithdrawError(400, `your account ${to} can't receive this token yet: associate token ${token} in HashPack, then try again`);
      if (/INSUFFICIENT_TOKEN_BALANCE/.test(m)) throw new WithdrawError(409, "the balance just changed: try again in a few seconds");
      throw e;
    }
    // Hold the lock until the mirror shows the new balance, so a quick retry can't read the old one and eat the reserve.
    await mirror.waitFor(() => mirror.tokenBalance(plant.accounts.seller, token), (b) => b <= p.balance - p.units, 15).catch(() => undefined);
    log(`  ${plant.name} withdrew ${shortUsd(p.units)} to ${to} ${link.tx(tx)}`);
    try {
      await audit(plant.auditTopic, { role: "seller", id, key, client }, plant.name, "treasury.withdraw", `withdraw:${plant.name}:${tx}`, { amount: shortUsd(p.units), to, tx });
    } catch (e) {
      log(`  ${plant.name} withdraw ${tx}: audit entry failed: ${(e as Error).message}`); // the money moved; the tx is on HashScan
    }
    return { ok: true, amount: shortUsd(p.units), to, tx, kept: shortUsd(feeReserve()) };
  } finally {
    busy.delete(plant.name);
  }
}
