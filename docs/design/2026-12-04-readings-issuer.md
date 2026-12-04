# Design: readings + issuer (M2)

- **Tier:** 3 (x402 payments, minting, external APIs). **Prototype mode**: capacity, load balancing, scaling and circuit breakers skipped. Idempotency, timeouts, secrets and input validation are kept.
- **Goal:** the seller posts an hourly reading per plant to its meter topic and pays the issuer to certify worthwhile hours. The issuer checks the physics and mints only honest hours. **Done when** a replayed day gives each plant its readings, certificates for honest hours only, and logged rejections for the dishonest ones.
- **Builds on:** M1 `packages/hedera`. Requirements from `the pre-build tool checks` checks 7, 8, 9a and follow-up C.

## 1. Components

| Component | Interface | Owns |
|---|---|---|
| `packages/energy` (new, pure + fetch) | `weather(lat, lon, utcDate) → Map<hour, {ghi, wind80}>` (Open-Meteo, cached); `simSolarKwh`, `simWindKwh`, `powerCurve`; `checkReading(...) → {ok} \| {ok:false, reason}` | Weather cache `state/weather/` |
| `packages/hedera` additions | `postReading(plant, reading) → meterSeq`; `getReading(plant, seq)`; `x402.ts`: `issuerResourceServer()`, `payingFetch(party, maxUnits)` (asset, network and facilitator all from `cfg`) | — |
| `apps/seller` (one service, all plants) | CLI: `pnpm seller --replay 2026-12-03 [--dishonest]`, or live (processes the previous hour at :10) | Seller book `state/<net>-seller.json` (hour → reading seq, request, result) |
| `apps/seller/deye.ts` | `roofHour(hour) → {kWh, coveredSec}` from `/station/history/power` | Deye token in memory; raw frames cached `state/deye/` |
| `apps/issuer` (Express) | `POST /issue` (x402-gated), `GET /health` | Issuer ledger (M1) |

```
seller ──(1) reading JSON──▶ meter topic (submit key = seller)
   │
   └─(2) POST /issue {plant, items:[{hour, meterSeq}]} + x402 fee ──▶ issuer
                                     issuer: read each reading FROM HCS by seq (not from the body)
                                             Open-Meteo for that plant-hour → checkReading
                                             pass → mintCertificate → seller   fail → audit reject + reason
```

## 2. Decisions to confirm

1. **Issuer trusts nothing in the request body except pointers.** The body names `{plant, hour, meterSeq}`. The issuer fetches that message from the plant's meter topic (only the seller key can post there) and checks that plant and hour match. **The certificate's `seq` = the meter topic sequence number**, so every certificate links to its reading on-chain.
2. **Issuance fee = 0.0001 USD per `/issue` call** (both networks, in config), paid in the USD token to the issuer over x402 (exact scheme, facilitator pays HBAR). One call may carry **up to 6 hours of one plant**, so batching is real: one fee, several mints.
3. **Seller rule (documented, logged):** per plant, keep a queue of completed hours with kWh > 0 that haven't been certified. Send when the queue's value ≥ 3 × fee or the queue holds 6 hours. At the end of the day, send the remainder if it's worth ≥ fee, otherwise skip it and log "worth X < fee Y". A roof noon hour (0.2 kWh ≈ 0.0006 USD) goes alone; early-morning roof hours get batched.
4. **Plant locations (public, rounded):** roof-lagos 6.51, 3.25 ("Lagos"); solar-sim 6.58, 3.98 (Epe); **wind-sim 6.30, 3.40, offshore Lagos**. Onshore Lagos averages 3.1 m/s at 80 m, below cut-in; offshore averages 4.6 m/s (max 6.6, checked 2–3 Dec).
5. **Physics checks (issuer), all from its own Open-Meteo fetch at the plant's registered location:**
   - kWh ≤ capacity × 1 h.
   - **Night** (GHI < 10 W/m²): average power < 50 W → counts as zero (nothing to certify). Solar ≥ 50 W at night → **reject "solar at night"**.
   - **Solar by day:** kWh ≤ capacity × GHI/1000 × **1.3**. The roof's curtailed `generationPower` is only ever compared against this bound, never used as a sunlight proxy.
   - **Wind:** kWh ≤ capacity × curve(v80) × 1.3 + 2 % of capacity. Curve: cut-in 3 m/s, rated 10 m/s, cut-out 25 m/s, cubic in between.
   - Same plant-hour never issued twice (ledger).
6. **Sim models (seller):** solar = capacity × GHI/1000 × 0.80; wind = capacity × curve(v80). **`--dishonest`**: solar-sim posts 20 % of capacity at every night hour, and the issuer rejects them.
7. **Seller needs USD for fees:** setup seeds the seller (testnet 5 tUSD, mainnet 0.50 USDC) from the operator.
8. **Replay day: 2026-12-03** (the first full day of Deye history). Replay runs the 24 hours back to back as fast as the chain allows (about 10 min). The "simulated day in minutes" clock stays in M3.

## 3. Hours and data

- All hours use M1's `time.ts`. Open-Meteo is called with `timezone=GMT` and `start_date`/`end_date` covering the day **plus the next day** (our 23Z is Open-Meteo's next-day 00:00).
- **Roof kWh:** frames in `[hourStart, hourEnd)`. Each frame counts for the gap to the next frame, capped at 600 s (the last one for 300 s). kWh = Σ W × dt / 3.6e6. Readings record `coveredSec`. Below 50 min of coverage the seller still posts the reading (measured part only, which is conservative) and logs the coverage.
- **Reading message** (meter topic): `{v:1, plant, hour, kWh:"0.207", avgW, source:"deye"|"sim", coveredSec}`. No station id, address or exact coordinates.
- Deye: check `code === "1000000"` on every response (errors come as HTTP 200). Use `generationPower` for energy produced.

## 4. Failure, idempotency, limits

| Step | Key / guard | Fails or runs twice |
|---|---|---|
| post reading | seller book `plant:hour` → meterSeq | Already posted → reuse the seq, no second message |
| /issue request | seller book marks `requested` before paying | A rerun asks the issuer first: items already issued come back as `duplicate` (paid twice at most once on a crash, 0.0001 USD) |
| mint | M1 ledger `plant:hour`, **plus the M1 crash fix: a `pending` entry before mint**; a rerun with `pending` checks the mirror for that metadata before minting | No double mint |
| issuer rejects | audit `reject:<plant>:<hour>` with reason and measured vs bound | Fee is kept: that's the cost of a dishonest claim |

- Timeouts: Open-Meteo 10 s (2 retries), Deye 15 s (2 retries), mirror 8 s (M1), issuer call 60 s. The x402 server retries the facilitator's `/supported` at startup (3×, backoff) and `/health` reports it.
- Limits: `/issue` body ≤ 4 KB, ≤ 6 items, known plant, hour complete, seq integer. Replay loops are capped at 24 hours. Open-Meteo is cached per (location, date): completed past days are kept, and anything touching the last 24 h is refetched after 1 h.
- x402 client: `spendControls.allowedAssets = [{network, USD token, maxAmountPerPayment: fee}]`, so the seller can't be charged more than the fee.

## 5. Security

- Deye credentials and station id stay in `.env`, and are never logged or posted. Roof location public = 6.51, 3.25, "Lagos".
- The issuer reads readings only from HCS, so a forged body can't certify an unposted reading. Meter-topic payloads are parsed as data, with strict field validation.
- The issuer listens on localhost for M2. A public deploy (M4/M6) adds the x402 gate as the only entry.

## 6. Tests

| Rule | Test |
|---|---|
| Hour mapping | Weather for our `12Z` is Open-Meteo's `13:00` GMT value; a 23Z hour uses the next day's 00:00 |
| Roof integration | Synthetic frames: steady 1000 W with 300 s steps → 1.000 kWh; one 600 s gap counted once; frames outside the hour ignored |
| Physics | Night + ≥ 50 W solar → reject; night + < 50 W → zero; day above the GHI bound → reject; at the bound → pass; over capacity → reject; wind above curve → reject |
| Seller rule | Queue below 3 × fee waits; 6 hours sends; end of day below fee → skip with reason |
| Pointer trust | A meterSeq whose message names another plant or hour → rejected |
| x402 cap | The fee amount passes spendControls; fee + 1 is refused |
| **Replay (on-chain)** | 2026-12-03 with `--dishonest`: 3 × 24 readings posted, certificates only for honest non-zero hours, every dishonest night hour rejected and audited, roof batching visible. Rerun: no new readings, no new mints |

> **Status:** approved by the team before any code was written; the changes made at review and during the build are listed below.

## Approved 3 Dec with changes, and changes made during the build

- Approved changes: meterSeq never reused; a reading posted before its hour ended is rejected; fee in per-network config; **one solar formula** `limitKw = cap × GHI/1000 × 1.3 + 0.05` and wind `cap × curve × 1.3 + 0.05` (no night rule); replay = **Lagos day** 3 Dec = 2026-12-02T23Z..2026-12-03T22Z; the pending mint record is keyed on (plant, hour).
- **Seller zero rule kept from the brief:** the seller doesn't queue hours averaging < 50 W (roof night noise of 1–5 W), so it never pays a fee to certify noise. The issuer would still accept such an hour if asked (it's under the floor).
- **Duplicate vs second reading:** an already-certified hour with the SAME meterSeq returns `duplicate` (idempotent retry). With a DIFFERENT meterSeq it's rejected ("hour already certified"). Found in the first replay, where a dishonest reading came back as `duplicate`.
- **Mirror lag:** the issuer waits up to 10 s for the reading to appear on the mirror before rejecting it as missing.
- **e2e hours** now come from a fixed window before 2026-06-01, so test certificates never overlap a real day. The first replay collided with e2e certificates; testnet got a fresh collection and meter topics (old state archived in `state/archive-m2-try1/`).
- **Mainnet facilitator:** see the 4 Dec section below.

## Changes 4 Dec (approved by the team)

- **Facilitators, ordered per network in config:** testnet x402.org then own; mainnet Launa (`LAUNA_FACILITATOR_URL`, secret, logged as "launa") then own. At issuer startup each `/supported` is called in order; the first listing `exact` on our network is used. `FACILITATOR=<name>` forces one. The issuer logs the facilitator for every settlement and returns it in the `/issue` body; the seller audits it.
- **Launa read-only check (4 Dec):** `/supported` lists `exact` on `hedera:mainnet`, fee payer 0.0.10789914. No mainnet payment made yet.
- **Own facilitator (`apps/facilitator`):** `x402Facilitator` + Hedera `ExactHederaScheme`, fee payer = dedicated `facilitator` account funded by the operator. Localhost only. Guard: exact scheme, our network, the USD token, payTo one of our accounts (issuer, seller, treasury), amount ≤ approval threshold; 60 verify+settle calls per minute.
- **Fee 0.0003 USD** per `/issue` call on both networks, so early and late roof hours batch.
- **HBAR pre-flight:** the seller estimates the run (certificates × 0.45 HBAR, topic messages, settlements if our facilitator settles; × 1.25 margin) and refuses to start if the issuer, seller or our fee payer is short. Mainnet issuer target raised to 25 HBAR.
- **Mainnet operator** reads `HEDERA_MAINNET_OPERATOR_ID/KEY` (funder only). Mainnet setup not run yet.
- **Settle before mint (found in the run):** with the default "authorization" flow x402 settles AFTER the handler, so a failed settlement left a minted, unpaid certificate. The issuer route now uses the Hedera scheme's `upfront` flow: the fee settles first, then the handler runs. The trade-off: a 503 after settlement costs the seller one fee, and the retry returns `duplicate`.
- **Own facilitator bug fixed:** a shared SDK client failed after its first settlement with "NodeAccountId not recognized". Each settlement now gets a fresh client.
- **Seller resumes interrupted requests:** hours left `requested` by a stopped run are sent again on the next run (the issuer answers `duplicate` or re-checks).
- **Result:** 3 Dec replayed on a fresh collection (0.0.11721625) through our own facilitator. 48 certificates, 11 night claims rejected, roof hours sent in pairs, 40+ settlements with none failed.
