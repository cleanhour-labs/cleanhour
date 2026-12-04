// x402 payments on Base (real USDC, always Base mainnet): rate call and LLM calls.
// Guard: Base USDC only, a per-call cap (spendControls), and a daily Base cap checked before paying.
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { toClientEvmSigner } from "@x402/evm";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ROOT, hourLabel, lagosDate } from "@cleanhour/hedera";

export const BASE_NETWORK = "eip155:8453" as const;
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const BASE_DAILY_CAP_UNITS = 100_000n; // 0.10 USDC a day across all Base calls

export interface SpendEntry {
  at: string;
  what: string;
  units: string;
  tx?: string;
}
export type SpendBook = Record<string, SpendEntry[]>; // Lagos date -> entries

const bookFile = path.join(ROOT, "state", "base-spend.json");
export function loadSpend(): SpendBook {
  return fs.existsSync(bookFile) ? (JSON.parse(fs.readFileSync(bookFile, "utf8")) as SpendBook) : {};
}
function saveSpend(b: SpendBook) {
  fs.mkdirSync(path.dirname(bookFile), { recursive: true });
  fs.writeFileSync(bookFile, `${JSON.stringify(b, null, 2)}\n`);
}

export function spentToday(b: SpendBook, day: string): bigint {
  return (b[day] ?? []).reduce((a, e) => a + BigInt(e.units), 0n);
}

/** null = may pay `units` today; otherwise the reason not to. Pure. */
export function baseGuard(b: SpendBook, day: string, units: bigint, maxPerCall: bigint): string | null {
  if (units > maxPerCall) return `price ${units} above per-call cap ${maxPerCall}`;
  const spent = spentToday(b, day);
  if (spent + units > BASE_DAILY_CAP_UNITS) return `daily Base cap: spent ${spent} + ${units} > ${BASE_DAILY_CAP_UNITS}`;
  return null;
}

let account: ReturnType<typeof privateKeyToAccount> | null = null;
function signer() {
  const k = process.env.BASE_PRIVATE_KEY?.trim();
  if (!k) throw new Error("BASE_PRIVATE_KEY missing from .env");
  account ??= privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as `0x${string}`);
  const pub = createPublicClient({ chain: base, transport: http() });
  return toClientEvmSigner(account, pub);
}

export interface PaidResult {
  res: Response;
  units: bigint; // what was actually paid (0 if nothing)
  tx?: string;
}

/**
 * GET/POST `url`, paying at most `maxPerCall` Base USDC units, only if today's Base cap allows it.
 * The amount is read from the 402 before paying; anything else (another chain or asset) is refused.
 */
export async function paidFetchBase(what: string, url: string, init: RequestInit, maxPerCall: bigint): Promise<PaidResult> {
  const day = lagosDate(hourLabel(new Date()));
  const book = loadSpend();
  // Pre-check with the worst case (the cap per call), so a run can never pass the daily cap.
  const pre = baseGuard(book, day, maxPerCall, maxPerCall);
  if (pre) throw new BaseSpendRefused(pre);
  const client = x402Client.fromConfig({
    schemes: [{ network: BASE_NETWORK, client: new ExactEvmScheme(signer()) }],
    spendControls: {
      maxAmountPerPayment: false,
      allowedAssets: [{ network: BASE_NETWORK, asset: BASE_USDC, maxAmountPerPayment: maxPerCall.toString() }],
    },
  });
  let paidUnits = 0n;
  client.onAfterPaymentCreation(async (ctx) => {
    paidUnits = BigInt(ctx.selectedRequirements.amount);
  });
  const pay = wrapFetchWithPayment(fetch, client);
  const res = await pay(url, { ...init, signal: init.signal ?? AbortSignal.timeout(30_000) });
  const header = res.headers.get("payment-response");
  let tx: string | undefined;
  if (header) {
    try {
      tx = (JSON.parse(Buffer.from(header, "base64").toString()) as { transaction?: string }).transaction;
    } catch {
      /* data only: an unreadable header just means no tx hash */
    }
  }
  // Record every payment the client signed, even if the response failed: the daily cap must never undercount.
  if (paidUnits > 0n) {
    const b = loadSpend();
    (b[day] ??= []).push({ at: new Date().toISOString(), what, units: paidUnits.toString(), tx });
    saveSpend(b);
  }
  return { res, units: paidUnits, tx };
}

export class BaseSpendRefused extends Error {}
export const basescan = (tx: string) => `https://basescan.org/tx/${tx}`;
