// The open market, read from the market topic on Hedera: offers, bids (accepts), sales, declines. Pure over the
// messages (buildMarket) so it is tested on fixtures. Every message is DATA, accepted only from an account allowed
// to send it (the mirror's payer): our fleet, signed-up buyers and plants. Text in them is never followed.
import { assemble, type Msg, type RawMsg } from "./live.ts";

const ID = /^0\.0\.\d{1,12}$/;
const HOUR = /^\d{4}-\d{2}-\d{2}T\d{2}Z$/;
const USD = /^\d{1,6}(\.\d{1,6})?$/;
const KWH = /^\d{1,7}\.\d{3}$/;

export interface MarketOffer {
  offerId: string;
  plant: string;
  hour: string;
  serial: number;
  kWh: number;
  askUSD: number;
  usdPerMWh: number;
  rule: string;
  expiry: string;
  seller: string;
  at: string;
}
export interface MarketBid {
  bundle: string;
  offerIds: string[];
  buyer: string;
  bidUSD: number | null; // null: no bid field (fixed-price accept)
  mode: string;
  at: string;
  outcome: "won" | "lost" | "pending";
  reason?: string;
}
export interface MarketTrade {
  at: string;
  buyer: string;
  offers: MarketOffer[];
  kWh: number;
  askUSD: number;
  paidUSD: number;
  losers: MarketBid[]; // other buyers that bid for the same certificates
}
export interface MarketView {
  open: MarketOffer[];
  trades: MarketTrade[];
  contests: number;
  bids: number;
  offers: MarketOffer[]; // every offer seen
  allBids: MarketBid[]; // every bid, with its outcome
}

type Allowed = { sellers: Set<string>; buyers: Set<string> };

export function buildMarket(raw: RawMsg[], allowed: Allowed, now: Date): MarketView {
  const msgs: Msg[] = assemble(raw);
  const offers = new Map<string, MarketOffer>();
  const bids: MarketBid[] = [];
  const sale = new Map<string, string>(); // bundle -> at
  const decline = new Map<string, string>(); // bundle -> reason
  for (const m of msgs) {
    if (!m.payer || m.text.length > 8000) continue;
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(m.text);
    } catch {
      continue;
    }
    if (!j || j.v !== 1) continue;
    if (j.type === "offer" && allowed.sellers.has(m.payer)) {
      if (typeof j.offerId !== "string" || typeof j.plant !== "string" || !HOUR.test(String(j.hour)) || !Number.isInteger(j.serial) || !KWH.test(String(j.kWh)) || !USD.test(String(j.priceUSD))) continue;
      offers.set(j.offerId, { offerId: j.offerId, plant: j.plant.slice(0, 32), hour: String(j.hour), serial: j.serial as number, kWh: Number(j.kWh), askUSD: Number(j.priceUSD), usdPerMWh: Number(j.usdPerMWh) || 0, rule: typeof j.rule === "string" ? j.rule.slice(0, 20) : "", expiry: String(j.expiry ?? ""), seller: m.payer, at: m.at });
    } else if (j.type === "accept" && allowed.buyers.has(m.payer) && typeof j.bundle === "string" && Array.isArray(j.offerIds)) {
      const ids = j.offerIds.filter((x): x is string => typeof x === "string").slice(0, 10);
      const bid = typeof j.bidUSD === "string" && USD.test(j.bidUSD) ? Number(j.bidUSD) : null;
      bids.push({ bundle: j.bundle.slice(0, 40), offerIds: ids, buyer: typeof j.buyer === "string" && ID.test(j.buyer) ? j.buyer : m.payer, bidUSD: bid, mode: String(j.mode), at: m.at, outcome: "pending" });
    } else if ((j.type === "sale" || j.type === "cosigned") && allowed.sellers.has(m.payer) && typeof j.bundle === "string") {
      sale.set(j.bundle, m.at);
    } else if (j.type === "decline" && allowed.sellers.has(m.payer) && typeof j.bundle === "string") {
      decline.set(j.bundle, typeof j.reason === "string" ? j.reason.slice(0, 200) : "declined");
    }
  }
  for (const b of bids) {
    if (sale.has(b.bundle)) b.outcome = "won";
    else if (decline.has(b.bundle)) {
      b.outcome = "lost";
      b.reason = decline.get(b.bundle);
    }
  }
  const sold = new Set(bids.filter((b) => b.outcome === "won").flatMap((b) => b.offerIds));
  const open = [...offers.values()].filter((o) => !sold.has(o.offerId) && Date.parse(o.expiry) > now.getTime()).sort((a, b) => b.hour.localeCompare(a.hour) || a.plant.localeCompare(b.plant));
  const overlaps = (a: MarketBid, b: MarketBid) => a !== b && a.offerIds.some((id) => b.offerIds.includes(id));
  const trades: MarketTrade[] = bids
    .filter((b) => b.outcome === "won")
    .map((b) => {
      const os = b.offerIds.map((id) => offers.get(id)).filter((o): o is MarketOffer => !!o);
      const ask = os.reduce((t, o) => t + o.askUSD, 0);
      return { at: sale.get(b.bundle) ?? b.at, buyer: b.buyer, offers: os, kWh: os.reduce((t, o) => t + o.kWh, 0), askUSD: ask, paidUSD: b.bidUSD ?? ask, losers: bids.filter((x) => x.outcome === "lost" && overlaps(x, b)) };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  return { open, trades, contests: trades.filter((t) => t.losers.length).length, bids: bids.length, offers: [...offers.values()], allBids: bids };
}

/** One certificate's market story: its offer(s) and every bid that named it, oldest first. Pure. */
export function certificateMarket(m: MarketView, serial: number) {
  const offers = m.offers.filter((o) => o.serial === serial).sort((a, b) => a.at.localeCompare(b.at));
  const ids = new Set(offers.map((o) => o.offerId));
  const bids = m.allBids.filter((b) => b.offerIds.some((id) => ids.has(id))).sort((a, b) => a.at.localeCompare(b.at));
  return { offers, bids, winner: bids.find((b) => b.outcome === "won") ?? null };
}
