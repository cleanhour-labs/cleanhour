// The interface's view of the market. Live data and sample data both arrive in these shapes,
// so a page never knows which source it reads.

/** How an offer was priced: base rate, scarce hour, or stored energy (the battery). */
export type Rule = "scarce" | "normal" | "storage";

export type Source = "sample" | "testnet" | "mainnet";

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
  rule: Rule;
}

export interface Rejection {
  plant: string;
  kWh: number;
  meterSeq: number;
  reason: string;
}

/** An offer the buyer refused on its own checks (wrong certificate, physics), with any note it carried, as data. */
export interface RefusedOffer {
  offerId: string;
  plant: string;
  reasons: string[];
  note?: string;
}

/** `serial` is the first certificate; an hour can be covered by several (each at most 100 kWh). */
export type Decision =
  | { kind: "buy"; serial: number; serials: number[]; plant: string; kWh: number; priceUSD: number; tx: string; why: string; approved?: boolean; partial?: boolean }
  | { kind: "waiting"; scheduleId: string; serial: number; serials: number[]; plant: string; kWh: number; priceUSD: number; why: string }
  | { kind: "dirty"; why: string; refusedPriceUSD?: number; overBudget?: boolean }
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
  refused: RefusedOffer[];
  /** The data centre's load that hour and how much of it certificates covered, when the buyer reports it. */
  load?: { kWh: number; covered: number };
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
  /** Jobs the buyer moved to cleaner hours that day. */
  shifts: PlanShift[];
  /** End of day: clean share against the same day without the agent (baseline). */
  coverage?: { cleanHours: number; matchedShare: number; baselineMatchedShare: number; storage?: { withBattery: number; withoutBattery: number } };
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
  offer?: { offerId: string; priceUSD: number; rule: Rule };
  sale?: { tx: string; priceUSD: number; viaSchedule?: string };
  burnTx?: string;
}

export interface Ids {
  collection: string;
  usdToken: string;
  market: string;
  audit: { buyer: string; issuer: string; seller: string };
  meter: Record<string, string>;
  accounts: { buyer: string; seller: string; issuer: string; treasury?: string; battery?: string };
  /** ENS names the ids were read from (Sepolia), when they came from ENS. */
  ens?: EnsNames;
}

export interface PlantRecord {
  name: string; // ENS name
  tech?: string;
  capacityKw?: number;
  place?: string;
  zone?: string;
  lastReading?: { hour: string; kWh: number; seq: number };
}

export interface EnsNames {
  root: string;
  buyer: string;
  issuer: string;
  /** battery.<root>, when it lists a Hedera account. */
  battery?: string;
  plants: Record<string, PlantRecord>;
}

export interface PlanShift {
  job: string;
  from: string;
  to: string;
  why?: string;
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
  /** The wallet whose signature large buys need, and the vault it co-owns with the buyer agent (vault.approver). */
  approver?: { vault: string; wallet: string };
  /** The network the visitor chose. With sample data it is still the one asked for, so the switch stays put. */
  network?: "testnet" | "mainnet";
  /** Set when the network was asked for but could not be read, so the screens say why they show sample data. */
  notice?: string;
}
