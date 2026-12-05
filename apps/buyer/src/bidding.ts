// How a buyer agent bids for a certificate other buyers may want. Decided in code (auditable, repeatable); the
// LLM only explains contested bids. Pure: every input is passed in, so each rule has a test.
//
//   value  = what covering this certificate is worth to me: up to my owner's cap over the asking price, the full cap
//            for an hour I moved a job into, half of it for base load, and never more extra than falling back to my
//            next-best certificates would cost me (or my budget pace allows).
//   expect = what it takes to win, learned from the market topic: the premiums that won recent contested sales.
//   bid    = asking price when nobody has competed lately; otherwise just above the expected winning premium,
//            never above my value. If I just lost this hour, at least a step above the bid that beat me.

export interface MarketRecord {
  at: string; // consensus time
  kind: "offer" | "accept" | "sale" | "decline";
  offerId?: string;
  askUnits?: bigint; // offer
  bundle?: string;
  offerIds?: string[]; // accept
  bidUnits?: bigint; // accept with a bid
  reason?: string; // decline
}

export interface Memory {
  contests: number; // contested spot sales in the window
  winningPremiumPct: number; // the highest premium that won one of them (0 when none)
  lastOutbidPct?: number; // the premium that beat me most recently, if I was outbid
}

/** Contested spot sales in the last `hours`: certificates two or more buyers bid for, and the premium that won. */
export function marketMemory(recs: MarketRecord[], now: Date, hours = 24, myBundles: Set<string> = new Set()): Memory {
  const since = now.getTime() - hours * 3_600_000;
  const ask = new Map<string, bigint>();
  for (const r of recs) if (r.kind === "offer" && r.offerId && r.askUnits !== undefined) ask.set(r.offerId, r.askUnits);
  const accepts = recs.filter((r) => r.kind === "accept" && r.bundle && r.offerIds && Date.parse(r.at) >= since);
  const sold = new Set(recs.filter((r) => r.kind === "sale" && r.bundle).map((r) => r.bundle!));
  const premium = (a: MarketRecord) => {
    const base = a.offerIds!.reduce((t, id) => t + (ask.get(id) ?? 0n), 0n);
    if (base <= 0n || a.bidUnits === undefined) return 0;
    return Math.max(0, Number(((a.bidUnits - base) * 10_000n) / base) / 100);
  };
  let contests = 0;
  let winning = 0;
  let lastOutbid: number | undefined;
  for (const a of accepts) {
    if (!sold.has(a.bundle!)) continue;
    const rivals = accepts.filter((b) => b !== a && b.offerIds!.some((id) => a.offerIds!.includes(id)));
    if (!rivals.length) continue;
    contests++;
    winning = Math.max(winning, premium(a));
    if (rivals.some((b) => myBundles.has(b.bundle!)) && !myBundles.has(a.bundle!)) lastOutbid = premium(a);
  }
  return { contests, winningPremiumPct: winning, ...(lastOutbid !== undefined ? { lastOutbidPct: lastOutbid } : {}) };
}

export interface BidInput {
  askUnits: bigint;
  capPct: number; // the owner's ceiling over the asking price (0-50)
  jobHour: boolean; // an hour the plan moved a job into
  fallbackUnits: bigint | null; // cost of covering the same kWh without these certificates (null: none left)
  paceUnits: bigint; // budget left / hours left today
  memory: Memory;
}

export interface BidDecision {
  bidUnits: bigint;
  valueUnits: bigint; // the most this certificate is worth to me
  premiumPct: number;
  why: string;
}

const pct = (units: bigint, p: number) => (units * BigInt(Math.round(p * 100))) / 10_000n;

export function decideBid(i: BidInput): BidDecision {
  const ask = i.askUnits;
  const cap = Math.max(0, Math.min(50, i.capPct));
  // How much extra a clean cover of this hour is worth: full cap for a job hour, half for base load.
  let extra = pct(ask, i.jobHour ? cap : cap / 2);
  const reasons: string[] = [i.jobHour ? "a job hour (worth my full cap)" : "base load (half my cap)"];
  // Never pay more extra than falling back to my next-best certificates would cost.
  if (i.fallbackUnits !== null) {
    const fallbackExtra = i.fallbackUnits > ask ? i.fallbackUnits - ask : 0n;
    if (fallbackExtra < extra) {
      extra = fallbackExtra;
      reasons.push(`a fallback costs only ${fallbackExtra} units more`);
    }
  } else reasons.push("no other clean certificate for this hour");
  // Nor more than my budget pace allows for one hour.
  if (ask + extra > i.paceUnits && i.paceUnits >= ask) {
    extra = i.paceUnits - ask;
    reasons.push("held to my budget pace");
  }
  const value = ask + extra;
  // What it takes to win, from the market's memory.
  let target = 0;
  if (i.memory.contests > 0) target = i.memory.winningPremiumPct + 1;
  if (i.memory.lastOutbidPct !== undefined) target = Math.max(target, i.memory.lastOutbidPct + 1);
  if (target === 0) reasons.push("no contests lately: bid the asking price");
  else reasons.push(`recent winning premium ${i.memory.winningPremiumPct}%${i.memory.lastOutbidPct !== undefined ? `, I was outbid at ${i.memory.lastOutbidPct}%` : ""}`);
  let bid = target > 0 ? ask + pct(ask, target) : ask;
  if (bid < ask) bid = ask;
  if (bid > value) {
    bid = value;
    reasons.push("capped at my value");
  }
  const premiumPct = ask > 0n ? Number(((bid - ask) * 10_000n) / ask) / 100 : 0;
  return { bidUnits: bid, valueUnits: value, premiumPct, why: reasons.join("; ") };
}
