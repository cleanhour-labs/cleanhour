# Design: market, supply feed, paid calls, naira budget (M3)

- **Tier:** 3 (payments on Hedera and Base, NFT sales, allowance changes). **Prototype mode**: capacity, load balancing and scaling skipped. Idempotency, timeouts, secrets, input validation and spend caps are kept.
- **Goal:** sellers post priced offers for their certificates; the buyer pays per call for the issuer's supply feed, pays once a day for an FX rate that resizes its USD cap from a naira budget, and makes spot buys. Every step is on-chain and audited.
- **Done when** a replayed day shows offers, paid feed calls, the daily rate call resizing the cap, spot buys and their audit entries.
- **Builds on:** M1 sale/budget/approval, M2 seller/issuer/x402. Pre-build tool checks: opencheap (wrong model id → 404 before 402; ~5 s per call), Base x402 is gasless for the payer (EIP-3009).
- **Checked against** the project design doc ("Changes after review", paid-call list, follow-ups, mainnet facilitator).

## 1. Components

| Component | Interface | Owns |
|---|---|---|
| `packages/market` (new) | `Offer` schema + `parseOffer` (strict); `postOffer`, `readOffers(fromSeq)`; `priceOffer(rule inputs) → USD/MWh`; `supplyView(ledger, offers, owners, window)` (pure) | Nothing on disk; the market topic is the record |
| `packages/hedera` additions | `topics.market` (setup: submit key = seller); `zone` on PlantSpec (`NG-LAGOS`); `supplyFeeUSD`, `dailyBudgetNGN`, `baseSpend` caps in config | — |
| `packages/paid` (new, Base x402 client) | `paidFetchBase(maxUnits)`; `llm(prompt, opts) → {text, via: "x402"\|"api-key", costUSD}`; `rates() → {usdcNgn, hbarUsd, source, at}` | Base spend book `state/base-spend.json`; rate cache `state/<net>-rates.json` (one per Lagos date) |
| `apps/issuer` | + `GET /supply?zone=NG-LAGOS&from=&to=` (x402, buyer pays) | — |
| `apps/seller` | + offers after each issuance; + `POST /sale {offerId, buyer}` → seller-signed sale bytes (M1 `offerSale`), localhost :4023 | Seller book: `offers[serial] → {offerId, seq, priceUnits}`, `sold[serial]` |
| `apps/buyer` (new, M3 minimal) | Daily: rates → resize allowance. Hourly: paid `/supply` → spot-buy rule → `/sale` → `verifyOffer` → submit. **M5 replaces only the decision function.** | Buyer book `state/<net>-buyer.json`: `buys[offerId]` (pending → done), `rateDay` |
| `scripts/replay-day.ts` | `pnpm replay 2026-12-03 --minutes 12`: a simulated clock drives seller and buyer hour by hour | — |

```
seller ──offer JSON──▶ market topic (submit key = seller)
buyer ──x402 0.0001 (Hedera)──▶ issuer GET /supply ──reads──▶ ledger + market topic + mirror owners
buyer ──POST /sale {offerId}──▶ seller ──signed sale bytes──▶ buyer verifyOffer → co-sign (allowance) → submit
buyer ──x402 $0.005 (Base)──▶ CoinGecko  →  allowance = dailyBudgetNGN / usdcNgn  (treasury sets it, audited)
agents ──x402 $0.001 (Base)──▶ opencheap LLM   (fallback: API key, logged "via api-key")
```

## 2. Decisions to confirm

1. **Offer message** (market topic, ≤1 KB): `{v:1, offerId, plant, zone, hour, serials:[n], kWh, priceUSDPerMWh, priceUSD, expiry}`. One certificate per offer. `offerId = <plant>:<hour>:<serial>:r<n>` (deterministic; `r` increments only on a reprice). Expiry = post time + 24 h. **Spot only:** an offer exists only for a minted, complete hour.
2. **Seller pricing rule (by its own supply):** base = `cfg.usdPerMWh` (3). Per plant, per Lagos day: hour kWh < 50 % of the plant's best hour so far → **×1.25** (scarce); otherwise **×1.0**. Roof and sims use the same rule. Price per certificate = kWh × USD/MWh, rounded up to 1 unit (0.000001 USD). Documented in README, logged with each offer.
3. **Supply feed:** `GET /supply?zone=NG-LAGOS&from=<hour>&to=<hour>`, window ≤ 48 h, hours must be complete. Returns, per hour, certificates that are minted, still held by the seller (mirror owner check, so sold or burned ones drop out) and have a live offer: `{hour, items:[{plant, serial, kWh, offerId, priceUSD, meterTopic, meterSeq}]}`. **Fee 0.0001 USD per call** (per-network config), x402 upfront flow like `/issue`.
4. **The buyer pays x402 fees from a small float:** the buyer account is associated with the USD token and holds a float (testnet 1.00, mainnet 0.10). The treasury tops it up with an audited transfer. Every x402 payment is in the buyer's audit and counts against its daily cap. (x402 can't spend an allowance; the payer must hold the token.)
5. **Naira budget:** `dailyBudgetNGN` per network: **testnet ₦10,000** (~$7.40), **mainnet ₦3,000** (~$2.20). At the first buyer step of each Lagos day: `rates()` → cap USD = budget / usdcNgn → `setBudget` (treasury allowance to the buyer, absolute, M1). Audit `budget:<date>` with rate, source, `at`, the old and new cap, and the tx. Large buys (> 1.00 USD) still use the vault and the 2-of-2 schedule.
6. **Rate source:** CoinGecko x402 `pro-api.coingecko.com/api/v3/x402/simple/price?ids=usd-coin,hedera-hashgraph&vs_currencies=ngn,usd`, **$0.005 Base USDC** (probed 4 Dec, unpaid 402). The free API lists `ngn` (USDC ≈ ₦1,357, HBAR ≈ $0.050). **First build step: one paid call to confirm the x402 response carries NGN; if not, switch to CoinMarketCap's x402 API.** One paid call per Lagos date (cached). Bounds: usdcNgn 500–5000, hbarUsd 0.005–5. Outside them, or if the call fails: use the last cached rate up to 7 days old, else keep the current cap and audit "rate unavailable".
7. **Issuer HBAR coverage:** the issuer reads the latest `rate` entry from the buyer's audit topic (public, bounds-checked) and logs "HBAR balance covers ~N issuances (≈ $X)" at startup and after each day's rate.
8. **LLM client:** opencheap x402, model `deepseek-v3.2` (checked against `app.opencheap.si/api/v1/models` at startup; a wrong id 404s before the 402), `max_tokens` ≤ 200, cap 1000 units per call. Fallback: an OpenAI-compatible endpoint with `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` in `.env`, used only on failure, and the result says `via: "api-key"`. In M3 it's built and smoke-tested with one call per replay ("explain today's purchases"); the buyer's real use is M5. **LLM output is data:** it never picks a tool, recipient or amount.
9. **Base spending guard (every Base x402 call):** `allowedAssets` = Base USDC only; per-call cap (rate 10,000 units, LLM 1,000); a daily Base cap of **$0.10** in `state/base-spend.json`, checked before paying. Every paid Base call goes to the buyer's audit with the tx hash.
10. **M3 spot-buy rule (placeholder; M5 replaces it):** each hour, buy the cheapest live offer for that hour if price ≤ the per-purchase cap (1.00 USD, the approval threshold) and ≤ the remaining allowance. Offers above the cap go to the scheduled 2-of-2 path; in replay that's logged "waiting for human signature" (`pnpm approve`). Stop when the allowance is spent.
11. **Replay clock:** `pnpm replay 2026-12-03 --minutes 12` maps the Lagos day onto N real minutes (24 steps). Step h: seller (M2, idempotent) posts readings, issues and offers for hour h; buyer (rate call on step 0), paid `/supply` for hours ≤ h, buy. All transactions are real; only the clock is simulated. **The buyer can't buy an hour after the simulated "now"** (no forward buys). **3 Dec reuses its 48 existing certificates** (no new mints, which saves HBAR); `--fresh` takes a new day.

## 3. Data and limits

- Offer parsing: strict (known plant, zone, `hour` complete, `serials` integers, price string ≤ 12 chars, expiry ISO); unknown fields ignored; invalid messages are logged and skipped.
- `/supply` body is built from our ledger + mirror; offers are matched by serial; the **latest** offer per serial wins (highest `r`); expired ones are dropped.
- The mirror owner check is batched: one `/tokens/<collection>/nfts?account.id=<seller>` page sweep per call (no N+1).
- Timeouts: CoinGecko 15 s, opencheap 30 s, issuer/seller HTTP 60 s, mirror 8 s (M1).

## 4. Failure, idempotency

| Step | Key | Runs twice / fails |
|---|---|---|
| post offer | seller book `offers[serial]` | Already posted → skip; a reprice gets the next `r` |
| sale | buyer book `buys[offerId]` = pending + signed bytes **before submit** | Retry resubmits the same bytes (DUPLICATE_TRANSACTION = already done) → mirror check |
| seller `/sale` | offerId + buyer | Same request → same frozen bytes (cached by offerId, valid ≤ 120 s, then rebuilt) |
| rate call | `rates[lagosDate]` | Cached after payment; a crash between pay and write costs one extra $0.005 at most |
| resize | `setBudget` absolute + audit `budget:<date>` | Re-running sets the same allowance |
| supply call | none (a read) | Each call pays its fee; the replay makes 1 call per step |
| LLM call | none | Counted in the Base spend book; daily cap stops runaway loops |

## 5. Security

- Buyer: offers and supply items are data. `verifyOffer` (M1) checks every leg (serial, seller, buyer, price = offer price) before signing. Per-purchase cap and allowance are enforced in code and on-chain; above-threshold → human 2-of-2.
- `/sale` listens on localhost only and signs only sales of the seller's own serials at its posted offer price.
- Secrets: `BASE_PRIVATE_KEY` in `.env` only (no LLM API key: no fallback). Small balances only.
- External strings (CoinGecko JSON, LLM text, offer memos) never choose a tool, recipient or amount.

## 6. Tests

| Rule | Test |
|---|---|
| Offer schema | Valid offer parses; bad hour / unknown plant / huge price / 2 KB message → rejected |
| Pricing | Hour < 50 % of the day's best → ×1.25; ≥ 50 % → ×1.0; rounding up to 1 unit |
| Supply view | Sold (owner ≠ seller), burned, expired-offer and future hours are excluded; latest `r` wins |
| Window limits | `from > to`, window > 48 h, incomplete hour → 400 before payment |
| Naira resize | ₦10,000 at 1356.94 → 7.369 USD cap; out-of-bounds rate → cached rate used; no rate → cap unchanged |
| Base guard | Daily cap reached → no payment made; price > per-call cap → refused by spendControls |
| No forward buys | Buyer refuses an offer whose hour starts after the simulated now |
| Buy idempotency | Same offerId twice → one sale on-chain |
| **Replay (on-chain)** | 3 Dec: offers on the market topic, 24 paid `/supply` calls, 1 paid rate call + resize audit, ≥1 spot buy settled, ≥1 large offer waiting for signature, all in the buyer's audit |

## 7. Costs per replayed day (testnet)

- HBAR: ~48 offer messages + ~30 buyer audit messages + a few sales ≈ 0.1 HBAR. No new mints when reusing 3 Dec.
- Base (real USDC): 1 rate call $0.005 + 1–3 LLM calls $0.001–0.003.
- New dependencies: `@x402/evm` (Base exact client) and `viem` (needed in M4 anyway).

## Open questions (answered at review, see below)

1. Pricing rule (×1.25 when hour < 50 % of the day's best): OK?
2. Daily budgets ₦10,000 testnet / ₦3,000 mainnet: OK?
3. Approve one paid CoinGecko call ($0.005 Base USDC) to confirm NGN, then one per Lagos day.
4. LLM fallback: which provider and key for `LLM_API_KEY` (any OpenAI-compatible endpoint)? Without one, the fallback logs "unavailable" and the LLM step is skipped.
5. Replay 3 Dec on the existing certificates (no new mints): OK?

> **Status:** approved by the team before any code was written; the changes made at review and during the build are listed below.

## Approved 4 Dec with changes, and changes made during the build

- **No direct seller-buyer calls (design doc).** The trade handshake is on the market topic: `accept` → seller posts the signed sale bytes (frozen for one node, valid 120 s, so stale bytes can't be replayed) → the buyer checks every leg, signs and submits. Large buys: the buyer creates the schedule and posts `accept {scheduleId}`; the seller checks the schedule's contents (`verifyScheduledSale`) before co-signing. Market topic submit key is 1-of-2 (seller or buyer); readers accept each message type only from the account that paid for it.
- **One budget (design doc).** Purchases, `/supply` fees and Base calls all count against the daily cap; the buyer writes one `book` audit entry per step (cap, purchases, supply fees, Base calls, remaining).
- **LLM:** no API-key fallback; failure logs "llm unavailable". Buyer only.
- **Mainnet solar-sim 750 kW** so the sunniest hour (~$1.31) needs the 2-of-2 approval.
- **CoinGecko x402 confirmed** with NGN at $0.005 (not $0.01).
- **Found in the run:** the mirror rejects `sequencenumber=gt:0` (now `gte:n+1`); the seller waits until the mirror shows its offers before the step continues (two hours were missed); pricing counts only certified hours (dishonest night readings made honest hours look scarce).
- **Result (testnet, 3 Dec):** 48 offers, 24 paid `/supply` calls (+2 paid calls that hit the reader bug and returned 503), rate ₦1,355.55 → cap 7.377 USD, 20 spot buys, 1 large buy waiting for the human signature, LLM explanation, all in the buyer's audit topic.
