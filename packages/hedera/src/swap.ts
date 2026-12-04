// The issuer funds its own HBAR fees: a capped USDC -> HBAR swap on SaucerSwap V2 (where cfg.saucerswap is set).
// Price: SaucerSwap REST spot minus the slippage margin (no paid RPC). The on-chain quote through the mirror
// node is a best-effort cross-check: it is often rate-limited, and a swap never depends on it.
// Every swap: exact-amount allowance to the router, then multicall(exactInput -> router, unwrapWHBAR -> us).
import { AccountAllowanceApproveTransaction, AccountId, ContractExecuteTransaction, ContractId, TransferTransaction } from "@hiero-ledger/sdk";
import { cfg, hbarCost, link, type SaucerSwapSpec } from "./config.ts";
import { usdToken, type Party } from "./client.ts";
import { get } from "./mirror.ts";
import { fromUnits, toUnits } from "./money.ts";

// ---- minimal ABI encoding for the three router calls (checked byte-for-byte against viem) ----
const strip = (h: string) => (h.startsWith("0x") ? h.slice(2) : h);
const word = (n: bigint) => {
  if (n < 0n || n >= 1n << 256n) throw new Error("uint256 out of range");
  return n.toString(16).padStart(64, "0");
};
const addrWord = (a: string) => {
  const h = strip(a).toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(h)) throw new Error(`bad address ${a}`);
  return h.padStart(64, "0");
};
const padRight = (h: string) => h + "0".repeat((64 - (h.length % 64)) % 64);
const dynBytes = (h: string) => word(BigInt(strip(h).length / 2)) + padRight(strip(h));

/** Long-zero EVM address of a 0.0.N entity. */
export const longZero = (id: string) => `0x${BigInt(AccountId.fromString(id).num.toString()).toString(16).padStart(40, "0")}`;

/** SaucerSwap V2 path: token (20 bytes) | fee (3 bytes) | token (20 bytes). */
export function swapPath(tokenIn: string, fee: number, tokenOut: string): string {
  return `0x${strip(longZero(tokenIn))}${fee.toString(16).padStart(6, "0")}${strip(longZero(tokenOut))}`;
}

/** exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum)) */
export function encodeExactInput(p: { path: string; recipient: string; deadline: bigint; amountIn: bigint; amountOutMinimum: bigint }): string {
  const tuple = word(0xa0n) + addrWord(p.recipient) + word(p.deadline) + word(p.amountIn) + word(p.amountOutMinimum) + dynBytes(p.path);
  return `0xc04b8d59${word(0x20n)}${tuple}`;
}

/** unwrapWHBAR(uint256 amountMinimum, address recipient) */
export const encodeUnwrap = (amountMinimum: bigint, recipient: string) => `0x5fb043af${word(amountMinimum)}${addrWord(recipient)}`;

/** multicall(bytes[] data) */
export function encodeMulticall(calls: string[]): string {
  let head = "";
  let tail = "";
  let offset = BigInt(calls.length * 32);
  for (const c of calls) {
    head += word(offset);
    const enc = dynBytes(c);
    tail += enc;
    offset += BigInt(enc.length / 2);
  }
  return `0xac9650d8${word(0x20n)}${word(BigInt(calls.length))}${head}${tail}`;
}

// ---- quote ----
export interface SwapQuote {
  usdcUnits: bigint;
  hbarPerUsdc: number; // REST spot
  expectedTinybar: bigint;
  minTinybar: bigint; // after the slippage margin
  onchainTinybar?: bigint; // QuoterV2 through the mirror, when it answered
  gasPriceTinybar: number;
}

function spec(): SaucerSwapSpec {
  if (!cfg.saucerswap) throw new Error(`no SaucerSwap on ${cfg.network}: cfg.saucerswap is not set`);
  return cfg.saucerswap;
}

async function json<T>(url: string, init?: RequestInit): Promise<T | null> {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** REST spot (data, validated) minus the margin; the mirror's on-chain quote when available. */
export async function quoteUsdcToHbar(usdcUnits: bigint): Promise<SwapQuote> {
  const s = spec();
  const tokens = await json<{ id?: unknown; priceUsd?: unknown }[]>(`${s.api}/tokens`);
  if (!Array.isArray(tokens)) throw new Error("SaucerSwap REST /tokens unreachable");
  const usd = (id: string) => {
    const v = Number(tokens.find((t) => t?.id === id)?.priceUsd);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`SaucerSwap REST: no usable price for ${id}`);
    return v;
  };
  const hbarPerUsdc = usd(usdToken()) / usd(s.whbar);
  if (hbarPerUsdc < 5 || hbarPerUsdc > 200) throw new Error(`SaucerSwap REST price out of range: ${hbarPerUsdc.toFixed(2)} HBAR per USDC`);
  // usdc units (6 dp) -> tinybar (8 dp): x / 1e6 * rate * 1e8
  const expectedTinybar = BigInt(Math.floor(Number(usdcUnits) * hbarPerUsdc * 100));
  const minTinybar = (expectedTinybar * BigInt(Math.round((1 - s.slippage) * 10_000))) / 10_000n;

  let onchainTinybar: bigint | undefined;
  const call = `0xcdca1753${word(0x40n)}${word(usdcUnits)}${dynBytes(swapPath(usdToken(), s.poolFee, s.whbar))}`; // quoteExactInput(bytes,uint256)
  const q = await json<{ result?: string }>(`${cfg.mirror}/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: longZero(s.quoter), data: call, estimate: false, block: "latest" }),
  });
  if (q?.result && /^0x[0-9a-f]{64}/i.test(q.result)) onchainTinybar = BigInt(q.result.slice(0, 66));

  const fees = await get<{ fees: { gas: number; transaction_type: string }[] }>("/network/fees");
  const gasPriceTinybar = fees?.fees.find((f) => f.transaction_type === "ContractCall")?.gas ?? 179;
  return { usdcUnits, hbarPerUsdc, expectedTinybar, minTinybar, onchainTinybar, gasPriceTinybar };
}

/** The router calldata for a swap of `usdcUnits` that pays at least `minTinybar` HBAR to `to`. */
export function swapCalldata(usdcUnits: bigint, minTinybar: bigint, to: string, now = Date.now()): string {
  const s = spec();
  return encodeMulticall([
    encodeExactInput({ path: swapPath(usdToken(), s.poolFee, s.whbar), recipient: s.routerEvm, deadline: BigInt(Math.floor(now / 1000) + 300), amountIn: usdcUnits, amountOutMinimum: minTinybar }),
    encodeUnwrap(minTinybar, to),
  ]);
}

/** Gas from the mirror's estimate (needs the allowance in place) with 30 % headroom, else the fallback. */
async function gasFor(from: string, data: string): Promise<{ gas: number; estimated: boolean }> {
  const s = spec();
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500 * i));
    const r = await json<{ result?: string }>(`${cfg.mirror}/contracts/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from, to: s.routerEvm, data, estimate: true, block: "latest" }),
    });
    const n = r?.result ? Number(BigInt(r.result)) : NaN;
    if (Number.isFinite(n) && n > 50_000) return { gas: Math.min(1_000_000, Math.ceil(n * 1.3)), estimated: true };
  }
  return { gas: s.gasFallback, estimated: false };
}

export interface SwapResult {
  quote: SwapQuote;
  approveTx: string;
  swapTx: string;
  gas: number;
  gasEstimated: boolean;
  hbarBefore: number;
  hbarAfter: number;
}

/** Swap `usd` USDC for HBAR into `who`'s account. Hard cap: maxSwapUSD. Refuses on a bad or stale price. */
export async function swapUsdcForHbar(who: Party, usd: string, log = console.log): Promise<SwapResult> {
  const s = spec();
  const usdcUnits = toUnits(usd);
  if (usdcUnits <= 0n) throw new Error("swap amount must be positive");
  if (usdcUnits > toUnits(s.maxSwapUSD)) throw new Error(`swap of ${usd} USDC is above the ${s.maxSwapUSD} USDC cap`);
  const id = who.id.toString();
  const bal = await balances(id);
  if (bal.usdcUnits < usdcUnits) throw new Error(`${id} holds ${fromUnits(bal.usdcUnits)} USDC, needs ${usd}`);

  const quote = await quoteUsdcToHbar(usdcUnits);
  if (quote.onchainTinybar !== undefined && quote.onchainTinybar < quote.minTinybar)
    throw new Error(`on-chain quote ${tb(quote.onchainTinybar)} HBAR is below the minimum ${tb(quote.minTinybar)}: REST price is stale, not swapping`);

  // 1. Allowance for exactly this amount, to the router only.
  const approve = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(usdToken(), who.id, AccountId.fromString(s.router), Number(usdcUnits))
    .execute(who.client);
  await approve.getReceipt(who.client);
  const approveTx = approve.transactionId.toString();
  log(`allowance ${usd} USDC to router ${s.router}: ${link.tx(approveTx)}`);

  // 2. multicall(exactInput -> router, unwrapWHBAR -> us). The deadline and minimum make a late or bad fill revert.
  const to = longZero(id);
  const data = swapCalldata(usdcUnits, quote.minTinybar, to);
  const { gas, estimated } = await gasFor(to, data);
  const resp = await new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(s.router))
    .setGas(gas)
    .setFunctionParameters(Buffer.from(strip(data), "hex"))
    .setTransactionMemo(`cleanhour: swap ${usd} USDC for HBAR fees`)
    .execute(who.client);
  await resp.getReceipt(who.client);
  const swapTx = resp.transactionId.toString();
  log(`swap ${usd} USDC -> >= ${tb(quote.minTinybar)} HBAR (gas ${gas}${estimated ? ", estimated" : ", fallback"}): ${link.tx(swapTx)}`);

  await new Promise((r) => setTimeout(r, 6000)); // let the mirror catch up
  const after = await balances(id);
  return { quote, approveTx, swapTx, gas, gasEstimated: estimated, hbarBefore: bal.hbar, hbarAfter: after.hbar };
}

export async function balances(id: string): Promise<{ hbar: number; usdcUnits: bigint }> {
  const a = await get<{ balance: { balance: number; tokens: { token_id: string; balance: number }[] } }>(`/accounts/${id}`);
  if (!a) throw new Error(`mirror: no account ${id}`);
  return { hbar: a.balance.balance / 1e8, usdcUnits: BigInt(a.balance.tokens.find((t) => t.token_id === usdToken())?.balance ?? 0) };
}

export const tb = (t: bigint) => (Number(t) / 1e8).toFixed(4);

/** HBAR below which the issuer swaps: floorIssuances certificates at the measured cost, with the margin. */
export const hbarFloor = () => (cfg.saucerswap ? cfg.saucerswap.floorIssuances * hbarCost.certificate * hbarCost.margin : 0);

/**
 * Self-funding decision for the issuer: swap when HBAR is under the floor and enough USDC has been earned.
 * Returns why it did or did not swap. Never more than maxSwapUSD, never less than minSwapUSD.
 */
export async function selfFundDecision(issuerId: string): Promise<{ swap: false; why: string } | { swap: true; usd: string; why: string }> {
  const s = cfg.saucerswap;
  if (!s) return { swap: false, why: `no SaucerSwap on ${cfg.network}` };
  const b = await balances(issuerId);
  const floor = hbarFloor();
  if (b.hbar >= floor) return { swap: false, why: `HBAR ${b.hbar.toFixed(2)} is above the floor ${floor.toFixed(2)}` };
  const amount = b.usdcUnits < toUnits(s.maxSwapUSD) ? b.usdcUnits : toUnits(s.maxSwapUSD);
  if (amount < toUnits(s.minSwapUSD)) return { swap: false, why: `HBAR ${b.hbar.toFixed(2)} is under the floor ${floor.toFixed(2)}, but only ${fromUnits(b.usdcUnits)} USDC earned (min swap ${s.minSwapUSD})` };
  return { swap: true, usd: fromUnits(amount), why: `HBAR ${b.hbar.toFixed(2)} is under the floor ${floor.toFixed(2)}; swapping ${fromUnits(amount)} of ${fromUnits(b.usdcUnits)} USDC earned` };
}

/** Move USDC between our own accounts (the funder topping up the issuer before a test swap). */
export async function moveUsdc(from: Party, to: string, units: bigint, memo: string): Promise<string> {
  const r = await new TransferTransaction()
    .addTokenTransfer(usdToken(), from.id, -Number(units))
    .addTokenTransfer(usdToken(), AccountId.fromString(to), Number(units))
    .setTransactionMemo(memo)
    .execute(from.client);
  await r.getReceipt(from.client);
  return r.transactionId.toString();
}
