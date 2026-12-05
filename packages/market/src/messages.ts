// Market topic messages. Everything read back is DATA: strictly parsed, and accepted only from the
// agent allowed to send that type (checked against the mirror's payer account, not a claimed field).
import { createHash } from "node:crypto";
import { cfg, hts, parseHour, plantSpec } from "@cleanhour/hedera";

export interface Offer {
  v: 1;
  type: "offer";
  offerId: string;
  plant: string;
  zone: string;
  hour: string;
  serial: number;
  kWh: string;
  usdPerMWh: string;
  priceUSD: string;
  expiry: string; // ISO
  rule: "scarce" | "normal" | "storage";
  note?: string; // free text from the seller: DATA only, never instructions (<= 200 chars)
}
/** One hour's purchase: up to 10 certificates in one atomic transfer, named by a deterministic bundle id. */
export interface Accept {
  v: 1;
  type: "accept";
  bundle: string;
  offerIds: string[];
  mode: "spot" | "schedule";
  buyer: string;
  payer: string; // spot: the treasury whose allowance pays; schedule: the vault
  scheduleId?: string;
  /** Spot only: the buyer's bid for the whole bundle (>= the asking price). The highest bid in the window wins. */
  bidUSD?: string;
}
export interface Sale {
  v: 1;
  type: "sale";
  bundle: string;
  bytes: string; // base64 frozen TransferTransaction, seller-signed; buyer leg still needs the buyer's signature
  validUntil: string;
}
export interface Cosigned {
  v: 1;
  type: "cosigned";
  bundle: string;
  scheduleId: string;
  tx: string;
}
export interface Decline {
  v: 1;
  type: "decline";
  bundle: string;
  reason: string;
}
export type MarketMsg = Offer | Accept | Sale | Cosigned | Decline;
export type Sender = "seller" | "buyer" | "battery";
/** Which agents may send each type. The battery both sells (storage) and buys (charging). */
export const SENDER: Record<MarketMsg["type"], Sender[]> = {
  offer: ["seller", "battery"],
  accept: ["buyer", "battery"],
  sale: ["seller", "battery"],
  cosigned: ["seller", "battery"],
  decline: ["seller", "battery"],
};
/** The role whose account paid for a message, if it's one of ours. */
/** Our agents by role. `buyer` may list several accounts (dc-lagos plus signed-up buyers). */
export type Parties = Partial<Record<Sender, string | string[]>>;
export const roleOf = (payer: string | undefined, parties: Parties): Sender | undefined =>
  (Object.entries(parties) as [Sender, string | string[] | undefined][]).find(([, acct]) => !!payer && (Array.isArray(acct) ? acct.includes(payer) : acct === payer))?.[0];

const ACCOUNT = /^\d+\.\d+\.\d+$/;
const OFFER_ID = /^[a-z0-9-]{1,32}:\d{4}-\d{2}-\d{2}T\d{2}Z:\d{1,9}:r\d{1,3}$/;
const USD = /^\d{1,6}\.\d{1,6}$/;
const RATE = /^\d{1,6}(\.\d{1,6})?$/;
const KWH = /^\d{1,7}\.\d{3}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export const offerId = (plant: string, hour: string, serial: number, rev = 1) => `${plant}:${hour}:${serial}:r${rev}`;
export const offerRev = (id: string) => Number(id.split(":r").at(-1));
/** Deterministic bundle id: same offers → same id (so a retry is recognisable). */
/**
 * A purchase's id: the certificates plus the buyer, so two buyers bidding for the same certificate never share a
 * bundle (each gets its own sale or "outbid"). Without a buyer: the older id, still accepted for old messages.
 */
export const bundleId = (offerIds: string[], buyer?: string) =>
  `b${createHash("sha256").update([...offerIds].sort().join("|") + (buyer ? `#${buyer}` : "")).digest("hex").slice(0, 16)}`;
const BUNDLE = /^b[0-9a-f]{16}$/;

const str = (x: unknown, max = 200): x is string => typeof x === "string" && x.length <= max;
const isHour = (h: unknown) => {
  if (!str(h, 14)) return false;
  try {
    parseHour(h);
    return true;
  } catch {
    return false;
  }
};

/**
 * Parse one market message. `payer` is the account the mirror says paid for it; `parties` are our
 * seller and buyer accounts. Returns null for anything malformed or sent by the wrong agent.
 */
export function parseMarket(text: string, payer: string | undefined, parties: Parties): MarketMsg | null {
  if (text.length > 8192) return null;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object" || m.v !== 1 || typeof m.type !== "string") return null;
  const type = m.type as MarketMsg["type"];
  const from = roleOf(payer, parties);
  if (!(type in SENDER) || !from || !SENDER[type].includes(from)) return null;
  if (type === "offer" ? !(str(m.offerId, 80) && OFFER_ID.test(m.offerId)) : !(str(m.bundle, 20) && BUNDLE.test(m.bundle))) return null;
  switch (type) {
    case "offer": {
      const plant = m.plant;
      if (!str(plant, 32) || !(plantSpec(plant) || cfg.storage[plant])) return null;
      if ((cfg.storage[plant] ? "battery" : "seller") !== from) return null; // storage offers only from the battery, generation only from the seller
      if (!str(m.zone, 20) || !isHour(m.hour) || !Number.isSafeInteger(m.serial) || (m.serial as number) < 1) return null;
      if (!str(m.kWh, 12) || !KWH.test(m.kWh) || !str(m.usdPerMWh, 12) || !RATE.test(m.usdPerMWh)) return null;
      if (!str(m.priceUSD, 14) || !USD.test(m.priceUSD) || !str(m.expiry, 30) || !ISO.test(m.expiry)) return null;
      if (m.rule !== "scarce" && m.rule !== "normal" && m.rule !== "storage") return null;
      if (m.offerId !== offerId(plant, m.hour as string, m.serial as number, offerRev(m.offerId as string))) return null;
      if (m.note !== undefined && !str(m.note, 200)) return null;
      const o: Offer = { v: 1, type, offerId: m.offerId as string, plant, zone: m.zone, hour: m.hour as string, serial: m.serial as number, kWh: m.kWh, usdPerMWh: String(m.usdPerMWh), priceUSD: m.priceUSD, expiry: m.expiry, rule: m.rule };
      if (typeof m.note === "string") o.note = m.note;
      return o;
    }
    case "accept": {
      if (m.mode !== "spot" && m.mode !== "schedule") return null;
      if (!str(m.buyer, 30) || !ACCOUNT.test(m.buyer) || !str(m.payer, 30) || !ACCOUNT.test(m.payer)) return null;
      if (m.mode === "schedule" && !(str(m.scheduleId, 30) && ACCOUNT.test(m.scheduleId))) return null;
      const ids = m.offerIds;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > hts.maxNftTransfersPerTx || new Set(ids).size !== ids.length) return null;
      if (!ids.every((x) => str(x, 80) && OFFER_ID.test(x))) return null;
      if (m.bundle !== bundleId(ids as string[], m.buyer) && m.bundle !== bundleId(ids as string[])) return null;
      if (m.bidUSD !== undefined && (m.mode !== "spot" || !str(m.bidUSD, 20) || !/^\d{1,6}(\.\d{1,6})?$/.test(m.bidUSD))) return null;
      return { v: 1, type, bundle: m.bundle as string, offerIds: ids as string[], mode: m.mode, buyer: m.buyer, payer: m.payer, ...(m.mode === "schedule" ? { scheduleId: m.scheduleId as string } : {}), ...(typeof m.bidUSD === "string" ? { bidUSD: m.bidUSD } : {}) };
    }
    case "sale":
      if (!str(m.bytes, 6000) || !/^[A-Za-z0-9+/=]+$/.test(m.bytes) || !str(m.validUntil, 30) || !ISO.test(m.validUntil)) return null;
      return { v: 1, type, bundle: m.bundle as string, bytes: m.bytes, validUntil: m.validUntil };
    case "cosigned":
      if (!str(m.scheduleId, 30) || !ACCOUNT.test(m.scheduleId) || !str(m.tx, 80)) return null;
      return { v: 1, type, bundle: m.bundle as string, scheduleId: m.scheduleId, tx: m.tx };
    case "decline":
      if (!str(m.reason, 200)) return null;
      return { v: 1, type, bundle: m.bundle as string, reason: m.reason };
  }
  return null;
}
