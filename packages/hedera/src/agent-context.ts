// Which agent the current code is running for. The original fleet runs with no context and reads
// state/<net>.json + .env as before. A signed-up agent runs inside withAgent(ctx, ...): loadState(), party(),
// keyFor(), vaultId() and auditTopic() then answer with ITS accounts, keys, topics. AsyncLocalStorage keeps
// concurrent agents apart, so one runner process can serve many buyers and plants.
import { AsyncLocalStorage } from "node:async_hooks";
import type { PrivateKey } from "@hiero-ledger/sdk";

export interface AgentRules {
  budgetNGN: number;
  approvalThresholdUSD: string;
  load: { baseKwh: number; jobs: { id: string; kWh: number; hours: number; earliest: number; deadline: number }[] };
  /** The weakest meter data it buys: vendor-read meters only, also self-reported, or also simulated (test money). */
  minTrust?: "vendor" | "self" | "simulated";
  /** How far over the asking price it bids when several buyers want the same certificate (0-50 %). */
  bidPremiumPct?: number;
}

export interface BuyerContext {
  role?: "buyer";
  name: string; // ENS-style label, e.g. "kemi-home"
  accounts: { buyer: string; treasury: string; vault: string };
  /** treasury is absent when the owner's own account is the treasury and vault (custody "owner"). */
  keys: { buyer: PrivateKey; treasury?: PrivateKey };
  /** "owner": nothing of the owner's is held here. Spot buys spend the allowance the owner granted from their own
   * account; large buys are scheduled straight from that account, so they need the owner's own signature. */
  custody?: "server" | "owner";
  auditTopic: string;
  approverKey: string; // the owner's wallet public key (hex, compressed ECDSA): the vault's 2nd key
  rules: AgentRules;
}

export interface SellerContext {
  role: "seller";
  name: string; // = the plant id
  accounts: { seller: string };
  keys: { seller: PrivateKey };
  meterTopic: string;
  auditTopic: string;
}

export type AgentContext = BuyerContext | SellerContext;

const store = new AsyncLocalStorage<AgentContext>();

export const withAgent = <T>(ctx: AgentContext, fn: () => Promise<T>): Promise<T> => store.run(ctx, fn);
export const currentAgent = (): AgentContext | undefined => store.getStore();
export const currentBuyer = (): BuyerContext | undefined => {
  const a = store.getStore();
  return a && a.role !== "seller" ? a : undefined;
};
export const currentSeller = (): SellerContext | undefined => {
  const a = store.getStore();
  return a?.role === "seller" ? a : undefined;
};
