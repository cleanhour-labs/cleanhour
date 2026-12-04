// M3 placeholder buy rule (M5 replaces this function only). Deterministic; no LLM involved.
import type { SupplyItem } from "@cleanhour/market";

export interface DayBook {
  capUnits: bigint; // naira budget / rate
  purchases: bigint; // spot buys + scheduled (committed) buys
  supplyFees: bigint; // x402 /supply fees (Hedera)
  baseCalls: bigint; // rate + LLM calls (Base USDC, 1:1)
}

/** One budget: everything counts against the same daily cap. */
export const remaining = (b: DayBook) => b.capUnits - b.purchases - b.supplyFees - b.baseCalls;

export type Choice =
  | { kind: "spot"; item: SupplyItem & { hour: string }; units: bigint; why: string }
  | { kind: "large"; item: SupplyItem & { hour: string }; units: bigint; why: string }
  | { kind: "none"; why: string };

/**
 * For the hour that just ended (`hour`): take the cheapest live offer. Spot if price <= per-purchase cap;
 * otherwise the scheduled 2-of-2 path, one waiting at a time. Never an hour after `hour` (no forward buys),
 * never above what's left of the day's budget.
 */
export function chooseBuy(p: {
  hours: { hour: string; items: SupplyItem[] }[];
  hour: string;
  book: DayBook;
  perPurchaseCap: bigint;
  largeWaiting: boolean;
  done: Set<string>; // offerIds already bought, scheduled or declined
  toUnits: (usd: string) => bigint;
}): Choice {
  const items = p.hours
    .filter((h) => h.hour === p.hour)
    .flatMap((h) => h.items.map((i) => ({ ...i, hour: h.hour })))
    .filter((i) => i.hour <= p.hour && !p.done.has(i.offerId))
    .map((i) => ({ item: i, units: p.toUnits(i.priceUSD) }))
    .sort((a, b) => (a.units < b.units ? -1 : a.units > b.units ? 1 : a.item.serial - b.item.serial));
  if (!items.length) return { kind: "none", why: `no clean certificate offered for ${p.hour}: dirty hour` };
  const { item, units } = items[0];
  const left = remaining(p.book);
  if (units > left) return { kind: "none", why: `cheapest offer ${item.priceUSD} USD > remaining budget: dirty hour` };
  if (units <= p.perPurchaseCap) return { kind: "spot", item, units, why: `cheapest of ${items.length} offers for ${p.hour}` };
  if (p.largeWaiting) return { kind: "none", why: `cheapest offer ${item.priceUSD} USD needs approval, and one large buy already waits` };
  return { kind: "large", item, units, why: `cheapest offer ${item.priceUSD} USD is above the per-purchase cap: needs the human's signature` };
}
