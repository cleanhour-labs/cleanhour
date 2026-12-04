// pnpm swap <usdc> [--dry-run] [--from-operator]
// The issuer swaps USDC for HBAR on SaucerSwap V2 (mainnet only), capped at maxSwapUSD per swap.
// --dry-run prints the live quote, the minimum, the gas and the calldata, and sends nothing.
// --from-operator first moves any USDC the issuer is short from the operator (the funder) to the issuer.
import { audit, mirror, balances, cfg, closeAll, fromUnits, hbarFloor, link, loadState, longZero, moveUsdc, operator, party, quoteUsdcToHbar, swapCalldata, swapUsdcForHbar, tb, toUnits } from "@cleanhour/hedera";

const args = process.argv.slice(2);
const usd = args.find((a) => /^\d+(\.\d{1,6})?$/.test(a));
const dry = args.includes("--dry-run");
const fromOperator = args.includes("--from-operator");
if (!usd) throw new Error("usage: pnpm swap <usdc> [--dry-run] [--from-operator]");
if (!cfg.saucerswap) throw new Error(`swaps run on mainnet only (NETWORK=${cfg.network})`);
const s = cfg.saucerswap;

try {
  const issuer = party("issuer");
  const id = issuer.id.toString();
  const units = toUnits(usd);
  const bal = await balances(id);
  const q = await quoteUsdcToHbar(units);
  const gasCost = (g: number) => (g * q.gasPriceTinybar) / 1e8;
  console.log(`${dry ? "DRY RUN" : "SWAP"} on ${cfg.network}: issuer ${id} (${longZero(id)})`);
  console.log(`  balances      ${bal.hbar.toFixed(4)} HBAR, ${fromUnits(bal.usdcUnits)} USDC (self-funding floor ${hbarFloor().toFixed(2)} HBAR)`);
  console.log(`  swap          ${usd} USDC -> HBAR via SaucerSwap V2 router ${s.router}, pool fee ${s.poolFee / 10_000} %, cap ${s.maxSwapUSD} USDC`);
  console.log(`  REST spot     ${q.hbarPerUsdc.toFixed(4)} HBAR per USDC -> expect ${tb(q.expectedTinybar)} HBAR`);
  console.log(`  minimum out   ${tb(q.minTinybar)} HBAR (spot - ${s.slippage * 100} %); below this the swap reverts`);
  console.log(`  on-chain      ${q.onchainTinybar !== undefined ? `${tb(q.onchainTinybar)} HBAR (QuoterV2 via mirror)` : "no answer (mirror rate-limited); REST price only"}`);
  console.log(`  gas           estimated after the allowance; fallback ${s.gasFallback} -> ${gasCost(s.gasFallback * 0.8).toFixed(3)} to ${gasCost(s.gasFallback).toFixed(3)} HBAR, plus ~0.05 USD (~${(0.05 * q.hbarPerUsdc).toFixed(2)} HBAR) for the allowance`);
  console.log(`  net, worst    ~${(Number(q.minTinybar) / 1e8 - gasCost(s.gasFallback) - 0.05 * q.hbarPerUsdc).toFixed(3)} HBAR after fees`);

  const short = units > bal.usdcUnits ? units - bal.usdcUnits : 0n;
  if (short && !fromOperator) throw new Error(`issuer holds ${fromUnits(bal.usdcUnits)} USDC, needs ${usd}: add --from-operator to move ${fromUnits(short)} USDC from the operator first`);
  if (dry) {
    if (short) console.log(`  would first move ${fromUnits(short)} USDC operator -> issuer`);
    const data = swapCalldata(units, q.minTinybar, longZero(id));
    console.log(`  would send    1) allowance ${usd} USDC to ${s.router}  2) multicall, ${(data.length - 2) / 2} bytes of calldata`);
    console.log("nothing sent.");
  } else {
    if (short) {
      const tx = await moveUsdc(operator(), id, short, "fund issuer for a SaucerSwap test swap");
      console.log(`moved ${fromUnits(short)} USDC operator -> issuer: ${link.tx(tx)}`);
      // The mirror lags consensus by a few seconds: wait until it shows the new balance (max ~20 s).
      await mirror.waitFor(() => balances(id), (b) => b.usdcUnits >= units, 20);
    }
    const res = await swapUsdcForHbar(issuer, usd);
    const got = res.hbarAfter - res.hbarBefore;
    console.log(`HBAR ${res.hbarBefore.toFixed(4)} -> ${res.hbarAfter.toFixed(4)} (net ${got >= 0 ? "+" : ""}${got.toFixed(4)} after both fees)`);
    const st = loadState();
    const a = await audit(st.topics.audit.issuer!, issuer, "issuer", "swap", `swap:${res.swapTx}`, {
      usdc: usd,
      hbarPerUsdc: Number(q.hbarPerUsdc.toFixed(4)),
      minHbar: tb(q.minTinybar),
      netHbar: got.toFixed(4),
      gas: res.gas,
      approveTx: res.approveTx,
      tx: res.swapTx,
      why: "manual test swap",
    });
    console.log(`audit: issuer topic seq ${a.seq} ${link.tx(a.txId)}`);
  }
} finally {
  closeAll();
}
