// Who may post on the market (agents' own accounts) and what to call them, for the Market and certificate pages.
import { fetchAgents } from "./agents.ts";
import { fetchPlants } from "./plants.ts";
import type { Net } from "./network.ts";
import type { Ids } from "./types.ts";

export interface MarketContext {
  sellers: Set<string>;
  buyers: Set<string>;
  names: Map<string, string>; // account -> agent name
  buyerHref: (account: string) => string | null;
}

export async function marketContext(net: Net, ids: Ids): Promise<MarketContext> {
  const [agents, plants] = await Promise.all([fetchAgents(net).catch(() => null), fetchPlants(net).catch(() => null)]);
  const names = new Map<string, string>([[ids.accounts.buyer, "dc-lagos"], [ids.accounts.seller, "fleet seller"]]);
  if (ids.accounts.battery) names.set(ids.accounts.battery, "battery-sim");
  for (const a of agents ?? []) names.set(a.accounts.buyer, a.name);
  for (const p of plants ?? []) names.set(p.accounts.seller, p.name);
  const agentNames = new Set((agents ?? []).map((a) => a.name));
  return {
    sellers: new Set([ids.accounts.seller, ...(ids.accounts.battery ? [ids.accounts.battery] : []), ...(plants ?? []).map((p) => p.accounts.seller)]),
    buyers: new Set([ids.accounts.buyer, ...(ids.accounts.battery ? [ids.accounts.battery] : []), ...(agents ?? []).map((a) => a.accounts.buyer)]),
    names,
    buyerHref: (acct) => {
      const n = names.get(acct);
      if (n === "dc-lagos") return "/buyer/dc-lagos";
      return n && agentNames.has(n) ? `/buyer/${n}` : null;
    },
  };
}
