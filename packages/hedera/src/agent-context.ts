// Which buyer agent the current code is running for. The original fleet (dc-lagos) runs with no context and reads
// state/<net>.json + .env as before. A signed-up agent runs inside withAgent(ctx, ...): loadState(), party(),
// keyFor(), vaultId() and auditTopic() then answer with ITS accounts, keys, vault and audit topic. AsyncLocalStorage
// keeps concurrent agents apart, so one runner process can serve many agents.
import { AsyncLocalStorage } from "node:async_hooks";
import type { PrivateKey } from "@hiero-ledger/sdk";

export interface AgentRules {
  budgetNGN: number;
  approvalThresholdUSD: string;
  load: { baseKwh: number; jobs: { id: string; kWh: number; hours: number; earliest: number; deadline: number }[] };
}

export interface AgentContext {
  name: string; // ENS-style label, e.g. "kemi-home"
  accounts: { buyer: string; treasury: string; vault: string };
  keys: { buyer: PrivateKey; treasury: PrivateKey };
  auditTopic: string;
  approverKey: string; // the owner's wallet public key (hex, compressed ECDSA): the vault's 2nd key
  rules: AgentRules;
}

const store = new AsyncLocalStorage<AgentContext>();

export const withAgent = <T>(ctx: AgentContext, fn: () => Promise<T>): Promise<T> => store.run(ctx, fn);
export const currentAgent = (): AgentContext | undefined => store.getStore();
