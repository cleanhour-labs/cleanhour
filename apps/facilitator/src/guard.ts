// What our facilitator agrees to pay HBAR fees for: our own market's payments only.
// Without this, anyone who can reach it could make our fee payer settle their transfers.

export interface GuardPolicy {
  network: string;
  asset: string; // the USD token
  payees: string[]; // our agent accounts
  maxUnits: bigint; // per payment
  minUnits: bigint; // our smallest fee: below it, settling would cost our fee payer more HBAR than it's worth
}

export interface Requirements {
  scheme?: string;
  network?: string;
  asset?: string;
  payTo?: string;
  amount?: string;
}

/** null = allowed, otherwise the reason to refuse. */
export function refuse(req: Requirements, p: GuardPolicy): string | null {
  if (req.scheme !== "exact") return `scheme ${req.scheme} not served`;
  if (req.network !== p.network) return `network ${req.network} not served`;
  if (req.asset !== p.asset) return `asset ${req.asset} not served`;
  if (!req.payTo || !p.payees.includes(req.payTo)) return `payTo ${req.payTo} is not a Cleanhour account`;
  if (!req.amount || !/^\d{1,30}$/.test(req.amount)) return "bad amount";
  if (BigInt(req.amount) > p.maxUnits) return `amount ${req.amount} above cap ${p.maxUnits}`;
  if (BigInt(req.amount) < p.minUnits) return `amount ${req.amount} below the smallest fee ${p.minUnits}`;
  return null;
}

/** Sliding one-minute window: at most `perMinute` calls. */
export function rateLimiter(perMinute: number, now = () => Date.now()) {
  const hits: number[] = [];
  return () => {
    const t = now();
    while (hits.length && t - hits[0] >= 60_000) hits.shift();
    if (hits.length >= perMinute) return false;
    hits.push(t);
    return true;
  };
}
