// The interface's view of the market. Live data and sample data both arrive in these shapes,
// so a page never knows which source it reads.

export type Source = "sample" | "testnet";

/** "real" = certificate from roof-lagos, "bought" = certificate from a simulated plant. */
export type HourState = "real" | "bought" | "waiting" | "dirty" | "future";

export interface Reading {
  plant: string;
  kWh: number;
  meterSeq: number;
  source: "deye" | "sim";
}

export interface OfferView {
  offerId: string;
  plant: string;
  serial: number;
  kWh: number;
  priceUSD: number;
  rule: "scarce" | "normal";
}

export interface Rejection {
  plant: string;
  kWh: number;
  meterSeq: number;
  reason: string;
}

export type Decision =
  | { kind: "buy"; serial: number; plant: string; kWh: number; priceUSD: number; tx: string; why: string; approved?: boolean }
  | { kind: "waiting"; scheduleId: string; serial: number; plant: string; kWh: number; priceUSD: number; why: string }
  | { kind: "dirty"; why: string; refusedPriceUSD?: number }
  | { kind: "none" };

export interface Hour {
  id: string; // UTC start label, e.g. "2026-12-03T19Z"
  date: string; // Lagos date
  lagos: number; // Lagos hour 0-23
  state: HourState;
  isNow: boolean;
  readings: Reading[];
  offers: OfferView[];
  rejections: Rejection[];
  decision: Decision;
}

export interface Book {
  budgetNGN: number;
  rateNGN: number; // naira per USDC that day
  capUSD: number;
  purchasesUSD: number;
  supplyFeesUSD: number;
  baseCallsUSD: number;
  remainingUSD: number;
}

export interface Day {
  date: string; // Lagos date YYYY-MM-DD
  hours: Hour[]; // 24, Lagos 00..23
  book: Book;
}

export interface AuditEntry {
  topic: "buyer" | "issuer" | "seller";
  seq: number;
  at: string; // ISO
  agent: string;
  type: string;
  data: Record<string, unknown>;
}

export interface Certificate {
  serial: number;
  plant: string;
  hour: string;
  kWh: number;
  meterSeq: number;
  readAt: string;
  mintTx: string;
  offer?: { offerId: string; priceUSD: number; rule: "scarce" | "normal" };
  sale?: { tx: string; priceUSD: number; viaSchedule?: string };
  burnTx?: string;
}

export interface Ids {
  collection: string;
  usdToken: string;
  market: string;
  audit: { buyer: string; issuer: string; seller: string };
  meter: Record<string, string>;
  accounts: { buyer: string; seller: string; issuer: string; treasury: string };
}

export interface DataSet {
  source: Source;
  /** When the data was read (live) or the fixed moment the sample describes. */
  asOf: string;
  nowHour: string;
  days: Day[]; // oldest first, the last one is today (Lagos)
  audit: AuditEntry[];
  certificates: Certificate[];
  ids: Ids | null; // null for sample data: sample ids must never link to HashScan
  /** Set when testnet was asked for but could not be read, so the screens say why they show sample data. */
  notice?: string;
}
