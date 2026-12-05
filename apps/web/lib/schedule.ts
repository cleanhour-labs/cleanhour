// The website checks a waiting large buy before it offers the Approve button, the same way `pnpm approve-buy` does:
// the scheduled transfer on the ledger must be exactly the purchase the buyer agent recorded on its audit topic.
// Read from the mirror node (public data); decoded with the Hedera protobufs. Pure checker + one fetch.
import { mirrorFor, type Net } from "./network.ts";

export interface ExpectedBuy {
  scheduleId: string;
  serials: number[];
  priceUSD: number;
  collection: string;
  usdToken: string;
  buyer: string;
  sellers: string[]; // accounts allowed to be paid (seller, battery)
  vault?: string; // when known (the vault.approver audit entry): the only account allowed to pay
}

export interface ScheduleView {
  executed: string | null;
  deleted: boolean;
  expires: string | null;
  payer: string | null;
  /** null when the schedule matches the recorded purchase; otherwise why it does not. */
  problem: string | null;
}

type Acct = { shardNum?: unknown; realmNum?: unknown; accountNum?: unknown } | null | undefined;
type TokenTransferList = {
  token?: { tokenNum?: unknown } | null;
  transfers?: { accountID?: Acct; amount?: unknown }[] | null;
  nftTransfers?: { senderAccountID?: Acct; receiverAccountID?: Acct; serialNumber?: unknown }[] | null;
};
export type ScheduledBody = { cryptoTransfer?: { tokenTransfers?: TokenTransferList[] | null; transfers?: { accountAmounts?: unknown[] | null } | null } | null };

const id = (a: Acct) => (a?.accountNum != null ? `0.0.${String(a.accountNum)}` : "?");
const tok = (t: TokenTransferList) => (t.token?.tokenNum != null ? `0.0.${String(t.token.tokenNum)}` : "?");
const units = (usd: number) => BigInt(Math.round(usd * 1e6));

/** Exactly these certificates to the buyer, the vault pays the recorded price, only known sellers are paid. Pure. */
export function checkBody(body: ScheduledBody, e: ExpectedBuy): string | null {
  const ct = body.cryptoTransfer;
  if (!ct) return "the schedule is not a transfer";
  if ((ct.transfers?.accountAmounts ?? []).length) return "the schedule moves HBAR";
  const lists = ct.tokenTransfers ?? [];
  if (lists.some((t) => ![e.collection, e.usdToken].includes(tok(t)))) return "the schedule moves another token";
  const nfts = lists.filter((t) => tok(t) === e.collection).flatMap((t) => t.nftTransfers ?? []);
  const got = nfts.map((n) => Number(String(n.serialNumber))).sort((a, b) => a - b);
  const want = [...e.serials].sort((a, b) => a - b);
  if (got.join(",") !== want.join(",")) return `certificates ${got.join(", ")} instead of ${want.join(", ")}`;
  if (nfts.some((n) => id(n.receiverAccountID) !== e.buyer)) return "a certificate goes to someone other than the buyer";
  if (nfts.some((n) => !e.sellers.includes(id(n.senderAccountID)))) return "a certificate comes from an unknown seller";
  const usd = lists.filter((t) => tok(t) === e.usdToken).flatMap((t) => t.transfers ?? []);
  const out = usd.filter((x) => BigInt(String(x.amount)) < 0n);
  const inn = usd.filter((x) => BigInt(String(x.amount)) > 0n);
  if (out.length !== 1) return "more than one account pays";
  if (e.vault && id(out[0].accountID) !== e.vault) return `paid from ${id(out[0].accountID)}, not the vault ${e.vault}`;
  const price = -BigInt(String(out[0].amount));
  if (price !== units(e.priceUSD)) return `price ${Number(price) / 1e6} USD instead of ${e.priceUSD} USD`;
  if (inn.some((x) => !e.sellers.includes(id(x.accountID)))) return "an unknown account is paid";
  if (inn.reduce((a, x) => a + BigInt(String(x.amount)), 0n) !== price) return "payments do not add up";
  return null;
}

/** The schedule as the ledger has it, checked against the recorded purchase. Null when the mirror does not know it. */
export async function readSchedule(net: Net, e: ExpectedBuy): Promise<ScheduleView | null> {
  if (!/^0\.0\.\d{1,12}$/.test(e.scheduleId)) return null;
  const r = await fetch(`${mirrorFor(net)}/api/v1/schedules/${e.scheduleId}`, { signal: AbortSignal.timeout(10_000), next: { revalidate: 15 } } as RequestInit).catch(() => null);
  if (!r?.ok) return null;
  const s = (await r.json()) as { executed_timestamp?: string | null; deleted?: boolean; expiration_time?: string | null; payer_account_id?: string | null; transaction_body?: string };
  let problem: string | null = "the schedule body could not be read";
  try {
    const { proto } = await import("@hiero-ledger/proto");
    const body = proto.SchedulableTransactionBody.decode(Buffer.from(s.transaction_body ?? "", "base64")) as unknown as ScheduledBody;
    problem = checkBody(body, e);
  } catch {
    /* keep the problem */
  }
  const iso = (t?: string | null) => (t ? new Date(Number(t.split(".")[0]) * 1000).toISOString() : null);
  return { executed: iso(s.executed_timestamp), deleted: s.deleted === true, expires: iso(s.expiration_time), payer: s.payer_account_id ?? null, problem };
}
