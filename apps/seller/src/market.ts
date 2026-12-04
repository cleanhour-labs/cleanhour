// Seller on the market topic: posts priced offers for certificates it holds, and answers the buyer's
// accepts there (spot: seller-signed sale bytes; large: verify the schedule, then co-sign). The buyer and
// seller never talk directly: every step is an HCS message.
import fs from "node:fs";
import path from "node:path";
import { Transaction } from "@hiero-ledger/sdk";
import {
  OfferMismatch,
  ROOT,
  audit,
  cfg,
  collection,
  fromUnits,
  market,
  mirror,
  offerSale,
  party,
  loadState,
  sellerCosign,
  toUnits,
  verifyScheduledSale,
} from "@cleanhour/hedera";
import { MarketReader, marketTopic, offerId, postMarket, priceOffer, type Accept, type Offer } from "@cleanhour/market";
import { loadBook } from "./book.ts";

export interface MarketBook {
  offers: Record<string, { offerId: string; plant: string; hour: string; kWh: string; priceUnits: string; seq: number; expiry: string }>; // by serial
  sales: Record<string, { status: "signed" | "sold" | "cosigned" | "declined"; validUntil?: string; scheduleId?: string; reason?: string }>; // by offerId
  handled: Record<string, string>; // accept seq -> outcome
}

const file = path.join(ROOT, "state", `${cfg.network}-seller-market.json`);
export const loadMarketBook = (): MarketBook =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { offers: {}, sales: {}, handled: {} };
function saveMarketBook(b: MarketBook) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(b, null, 2)}\n`);
}

const key = (plant: string, hour: string) => `${plant}:${hour}`;

/**
 * Best (largest) kWh of `plant` among CERTIFIED hours of `dayHours` up to and including `hour`.
 * Rejected readings (e.g. dishonest night claims) never count, or they would make honest hours look scarce.
 */
export function bestSoFar(
  readings: Record<string, { kWh: string }>,
  requests: Record<string, { status: string }>,
  plant: string,
  dayHours: string[],
  hour: string,
): number {
  let best = 0;
  for (const h of dayHours) {
    if (h > hour) break;
    const r = readings[key(plant, h)];
    const q = requests[key(plant, h)];
    if (r && (q?.status === "issued" || q?.status === "duplicate")) best = Math.max(best, Number(r.kWh));
  }
  return best;
}

/** Post one offer per certificate issued for `hours` that the seller still holds and hasn't offered yet. */
export async function postOffers(hours: string[], dayHours: string[], log = console.log): Promise<number> {
  const seller = party("seller");
  const book = loadBook();
  const mb = loadMarketBook();
  const held = new Set(
    (await mirror.allNfts(collection())).filter((n) => !n.deleted && n.owner === seller.id.toString()).map((n) => n.serial),
  );
  let posted = 0;
  let lastSeq = 0;
  for (const plant of Object.keys(cfg.plants)) {
    for (const hour of hours) {
      const req = book.requests[key(plant, hour)];
      const reading = book.readings[key(plant, hour)];
      if (!req || !reading || req.serial === undefined || (req.status !== "issued" && req.status !== "duplicate")) continue;
      const serial = req.serial;
      if (mb.offers[serial] || !held.has(serial)) continue;
      const p = priceOffer(reading.kWh, bestSoFar(book.readings, book.requests, plant, dayHours, hour));
      const offer: Offer = {
        v: 1,
        type: "offer",
        offerId: offerId(plant, hour, serial),
        plant,
        zone: cfg.plants[plant].zone,
        hour,
        serial,
        kWh: reading.kWh,
        usdPerMWh: p.usdPerMWh,
        priceUSD: p.priceUSD,
        expiry: new Date(Date.now() + market.offerTtlHours * 3_600_000).toISOString(),
        rule: p.rule,
      };
      const { seq } = await postMarket(seller, offer);
      lastSeq = seq;
      mb.offers[serial] = { offerId: offer.offerId, plant, hour, kWh: offer.kWh, priceUnits: p.units.toString(), seq, expiry: offer.expiry };
      saveMarketBook(mb);
      posted++;
      log(`    offer ${offer.offerId}: ${offer.kWh} kWh at ${p.usdPerMWh} USD/MWh (${p.rule}) = ${p.priceUSD} USD`);
    }
  }
  // Don't move on until the mirror shows the offers: readers (the issuer's supply feed) only see the mirror.
  if (lastSeq > 0) await mirror.waitFor(() => mirror.topicMessagesAfter(marketTopic(), lastSeq - 1, 1), (m) => m.length > 0, 15);
  return posted;
}

async function decline(mb: MarketBook, offerIdStr: string, reason: string, log: (s: string) => void) {
  const seller = party("seller");
  await postMarket(seller, { v: 1, type: "decline", offerId: offerIdStr, reason });
  mb.sales[offerIdStr] = { ...(mb.sales[offerIdStr] ?? {}), status: "declined", reason };
  log(`    seller declines ${offerIdStr}: ${reason}`);
  return `declined: ${reason}`;
}

async function handleAccept(mb: MarketBook, a: Accept, log: (s: string) => void): Promise<string> {
  const seller = party("seller");
  const entry = Object.entries(mb.offers).find(([, o]) => o.offerId === a.offerId);
  if (!entry) return decline(mb, a.offerId, "unknown offer", log);
  const [serialStr, o] = entry;
  const serial = Number(serialStr);
  const prior = mb.sales[a.offerId];
  if (prior?.status === "sold" || prior?.status === "cosigned") return "ignored: already sold";
  if (Date.parse(o.expiry) <= Date.now()) return decline(mb, a.offerId, "offer expired", log);
  const n = await mirror.nft(collection(), serial);
  if (n?.owner !== seller.id.toString() || n.deleted) {
    mb.sales[a.offerId] = { status: "sold" };
    return decline(mb, a.offerId, "certificate no longer held", log);
  }
  const terms = { serial, seller: seller.id.toString(), buyer: a.buyer, priceUnits: BigInt(o.priceUnits), offerId: a.offerId };

  if (a.mode === "spot") {
    if (prior?.status === "signed" && prior.validUntil && Date.parse(prior.validUntil) > Date.now()) return "ignored: signed bytes still valid";
    // Bytes are frozen for one node and valid 120 s; the buyer's leg still needs the buyer's signature.
    const bytes = await offerSale({ ...terms, payer: a.payer });
    const tx = Transaction.fromBytes(bytes);
    const validUntil = new Date(tx.transactionId!.validStart!.toDate().getTime() + market.saleValidSeconds * 1000).toISOString();
    await postMarket(seller, { v: 1, type: "sale", offerId: a.offerId, bytes: Buffer.from(bytes).toString("base64"), validUntil });
    mb.sales[a.offerId] = { status: "signed", validUntil };
    log(`    seller signed sale ${a.offerId} (${fromUnits(terms.priceUnits)} USD), valid until ${validUntil.slice(11, 19)}Z`);
    return "signed";
  }

  try {
    await verifyScheduledSale(a.scheduleId!, terms);
  } catch (e) {
    if (e instanceof OfferMismatch) return decline(mb, a.offerId, e.message, log);
    throw e;
  }
  const tx = (await sellerCosign(a.scheduleId!)) ?? "already signed";
  await postMarket(seller, { v: 1, type: "cosigned", offerId: a.offerId, scheduleId: a.scheduleId!, tx });
  mb.sales[a.offerId] = { status: "cosigned", scheduleId: a.scheduleId };
  log(`    seller verified and co-signed schedule ${a.scheduleId} for ${a.offerId} (${fromUnits(terms.priceUnits)} USD)`);
  return "cosigned";
}

/** Handle every accept on the market topic not handled yet. Idempotent: outcomes are keyed by message seq. */
export async function handleAccepts(reader: MarketReader, log = console.log): Promise<number> {
  await reader.poll();
  const mb = loadMarketBook();
  let n = 0;
  for (const r of reader.all) {
    if (r.msg.type !== "accept" || mb.handled[r.seq]) continue;
    try {
      mb.handled[r.seq] = await handleAccept(mb, r.msg, log);
    } catch (e) {
      mb.handled[r.seq] = `error: ${(e as Error).message}`;
      log(`    seller could not handle accept ${r.msg.offerId}: ${(e as Error).message}`);
    }
    saveMarketBook(mb);
    n++;
  }
  return n;
}

/** Mark spot sales that completed on-chain (the buyer now holds the certificate). */
export async function settleSold(log = console.log) {
  const seller = party("seller");
  const mb = loadMarketBook();
  for (const [serial, o] of Object.entries(mb.offers)) {
    const s = mb.sales[o.offerId];
    if (s?.status !== "signed") continue;
    const n = await mirror.nft(collection(), Number(serial));
    if (n && n.owner !== seller.id.toString()) {
      mb.sales[o.offerId] = { status: "sold" };
      await audit(loadState().topics.audit.seller!, seller, "seller", "sold", `sold:${o.offerId}`, { offerId: o.offerId, serial: Number(serial), to: n.owner, price: fromUnits(BigInt(o.priceUnits)) });
      log(`    sold ${o.offerId} to ${n.owner}`);
    }
  }
  saveMarketBook(mb);
}

