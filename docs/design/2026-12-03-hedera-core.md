# Design: Hedera core (`packages/hedera`), M1

**Status: APPROVED 3 Dec, with the review changes below folded in.**

- **Tier:** 3 (moves tokens, mints/burns, creates accounts). **Prototype mode**: capacity, load balancing, scaling and circuit breakers skipped. Idempotency, timeouts, secrets and input validation are kept.
- **Goal:** one library that every agent uses for accounts, certificates, sales, retirement, budget, approval and audit, on testnet or mainnet behind a single `NETWORK` switch. Proven by `scripts/e2e.ts` running clean twice.
- **SDK:** `@hiero-ledger/sdk` (the Hedera JS SDK after the Hiero rename; 2.91 was used in the pre-build tool checks).

## Review changes (3 Dec), these win over anything below

1. The **operator only funds and pays for setup**. It has no market role. Setup creates fresh accounts from it: issuer, seller, buyer agent, dc-lagos-treasury, buyer vault (2-of-2: agent key + human key). IDs go to a gitignored `state/<network>.json`. Keys go to `.env` only.
2. **Hour = UTC `YYYY-MM-DDTHHZ`, the START of the hour** (12Z = 12:00–13:00 UTC = 13:00–14:00 Lagos). Open-Meteo labels a value with the END of its hour, so its 13:00 UTC value is our 12Z. Both rules live in one tested helper, `time.ts`, and everything else uses it. The UI shows Lagos time. Metadata `<plant>:<hour>:<kWh>kWh:<seq>`, kWh to 3 decimals, ≤100 bytes.
3. **dc-lagos-treasury** holds the company's USD and grants the buyer agent its allowance (the budget). The naira resize in M3 changes this allowance.
4. **Large buys come from the vault's own balance** through a scheduled transaction (check 3). The treasury funds the vault with an explicit transfer that is logged to the audit topic. **Budget view = remaining allowance + vault balance.**
5. **Per-network market config:** price in USD/MWh, approval threshold (1.00 USD) and sim plant sizes. Testnet: a sim farm hour (1–2 MWh at a few USD/MWh) is above the threshold and needs the human; a roof hour (~0.2 kWh) never is. Mainnet: sim farms are scaled down so one approval can't drain a ~10 USDC budget.

## 1. Components and who owns what

| Component | Interface | Owns |
|---|---|---|
| `config.ts` | `cfg` (per-network table below), `link.*` explorer helpers, `envKey(role)` | The only place with network-specific values |
| `time.ts` | `hourLabel(date)`, `parseHour(label)`, `fromOpenMeteo(time, utcOffsetSeconds)`, `lagosRange(label)`, `isComplete(label, now)` | The hour convention |
| `money.ts` | `toUnits("1.25")`, `fromUnits(n)`, `priceUnits(kWh, usdPerMWh)` (bigint maths, no floats) | — |
| `client.ts` | `party(role)`: account id + key + client with timeouts | — |
| `mirror.ts` | `get(path)` with timeout, retry and a 5 req/s cap; `nft`, `allowance`, `tokenBalance`, `topicMessages`, `schedule` | — (read only) |
| `state.ts` | `loadState()` / `saveState()` for `state/<network>.json` | Public ids (local only) |
| `setup.ts` (lib) + `scripts/setup.ts` | Idempotent bootstrap: create whatever is missing | Accounts, stand-in USD, collection, topics |
| `certificate.ts` | `createPlant(plantId)`, `mintCertificate(plant, hour, kWh, seq)` (mint, then transfer to seller) | Issuer ledger `state/<network>-issuer-ledger.json` |
| `sale.ts` | Seller: `offerSale(...) → bytes`. Buyer: `verifyOffer(bytes, expected)`, `acceptSale(bytes, expected)` | — |
| `budget.ts` | Treasury: `setBudget(amountUSD)`, `fundVault(amountUSD)`. Buyer: `budgetView()` | Allowance |
| `approval.ts` | `scheduleLargeBuy(...)`, `sellerCosign(id)`, `approve(id, humanKey)`, `scheduleStatus(id)` | Schedules |
| `retire.ts` | `retire(serial, claimText)`: return with memo → issuer burns → buyer confirms | — |
| `audit.ts` | `audit(topic, event)`, `readAudit(topic)` (base64, chunk reassembly) | — |
| `scripts/e2e.ts`, `scripts/approve.ts` | The M1 run; the human cosign | — |

```
 operator (funder + setup fee payer only)
   │ creates accounts, topics, collection; funds HBAR (+ stand-in USD on testnet)
   ├── issuer ........ collection treasury + supply key: mint, deliver, burn
   ├── seller ........ holds certificates, signs offers, submit key on meter topics
   ├── dc-lagos-treasury ── allowance ──▶ buyer agent (spends via addApprovedTokenTransfer)
   │                    └── explicit transfer (audited) ──▶ vault
   └── vault (2-of-2: buyer agent key + human key) ── pays scheduled large buys
 every step ──▶ audit(topic) ──▶ HCS ──▶ mirror (base64)
```

| Account | Key | Holds / does |
|---|---|---|
| operator | `HEDERA_OPERATOR_*` | Pays setup. Testnet: treasury of the stand-in USD, funds dc-lagos-treasury once |
| issuer | `<NET>_ISSUER_KEY` | Collection treasury + supply key. Associated with USD (x402 fees in M2) |
| seller | `<NET>_SELLER_KEY` | Certificates. Associated with NFT + USD |
| buyer | `<NET>_BUYER_KEY` | Receives certificates, pays tx fees, spends the allowance. Holds no USD |
| dc-lagos-treasury | `<NET>_TREASURY_KEY` | The company's USD. Grants the allowance, funds the vault |
| vault | KeyList 2-of-2 (`<NET>_BUYER_KEY`, `<NET>_HUMAN_KEY`) | USD for large buys only |

- **Large buy delivers to the buyer agent**, paid from the vault: the scheduled tx is NFT seller→buyer + USD vault→seller. Retirement is then the normal buyer path, with no second human signature.
- **Collection:** infinite supply, treasury = supply = issuer, **no admin, wipe, freeze, KYC or pause key**. Memo says demo attestation.
- **Topics (no admin key):** one meter topic per plant (submit = seller); audit topics for issuer (submit = issuer), seller (submit = seller), buyer (submit = 1-of-2 buyer or treasury, so the treasury can log vault funding).

## 2. Per-network config

| | testnet | mainnet |
|---|---|---|
| Client / mirror | `Client.forTestnet()` / `testnet.mirrornode.hedera.com` | `Client.forMainnet()` / `mainnet-public.mirrornode.hedera.com` |
| USD token | stand-in (6 dp) from state | USDC `0.0.456858` |
| Facilitator (ordered list) | x402.org, then our own | Launa (secret URL), then our own |
| Explorer | `hashscan.io/testnet` | `hashscan.io/mainnet` |
| Price | 3 USD/MWh | 3 USD/MWh |
| Approval threshold | 1.00 USD | 1.00 USD |
| solar-sim / wind-sim | 2000 kW / 1500 kW (an hour of 1.5 MWh = 4.50 USD → approval) | 500 kW / 400 kW (an hour of at most 1.50 USD, so one approval can't drain 10 USDC) |
| roof-lagos | 6 kW (0.207 kWh = 0.000621 USD, never needs approval) | same |
| Initial HBAR (issuer/seller/buyer/treasury/vault) | 20/10/20/10/2 | 4/2/4/2/1 |

## 3. Flows and failure behaviour

| Flow | Steps | If it fails / runs twice |
|---|---|---|
| mint | validate → ledger check `plant:hour` → `TokenMint` (issuer) → transfer to seller → ledger → audit | Duplicate plant-hour refused before sending. Mint OK but transfer failed → ledger says `minted`, rerun only delivers |
| sell (≤ threshold) | Seller freezes a **buyer-paid** TransferTransaction (NFT seller→buyer; USD treasury→seller as an approved transfer), signs, hands over bytes. Buyer **decodes and checks** every leg against what it expected, pre-checks NFT owner and remaining allowance on the mirror, signs, submits | Pre-check avoids paying for a doomed tx. Retry = resubmit the **same signed bytes** (same TransactionId). Tampered bytes are refused before signing |
| large buy (> threshold) | Treasury tops up the vault if needed (audited) → buyer `ScheduleCreate` (memo `buy:<serial>:<offerId>`, expiry 24 h, admin = buyer key) → seller `ScheduleSign` → stays pending → human `ScheduleSign` (`scripts/approve.ts`) → executes | Before creating: a mirror lookup for a live schedule from the buyer with the same memo returns it. Expiry is deterministic (next hour start + 24 h), so an immediate retry is `IDENTICAL_SCHEDULE_ALREADY_CREATED` → existing id. (Changed during the build: with `now + 24 h` a retry created a second schedule.) `cancelSchedule()` deletes a pending one (admin = buyer key) |
| retire | Owner is buyer → transfer to issuer with memo `retire:<serial>:<claim>` (≤100 bytes) → audit. Owner is issuer → burn → issuer audit → buyer audit confirms with the burn tx | Each step checks on-chain state first, so a rerun resumes |
| budget | Treasury `AccountAllowanceApprove(buyer, USD, amount)`; `budgetView()` = mirror `amount` + vault balance | Over budget: refused in code; the chain also refuses with `AMOUNT_EXCEEDS_ALLOWANCE` (e2e shows both) |
| audit | JSON `{v, id, agent, type, at, data}`; `id` deterministic; SDK chunking up to 20 | Readers dedupe by `id`; poll up to 10× 1 s for mirror lag |

## 4. Idempotency keys

| Write | Key | Stored | Duplicate returns |
|---|---|---|---|
| setup | role/name in `state/<network>.json`; a key is written to `.env` **before** its account is created | state file, `.env` | existing id / existing key |
| mint | `plant:hour` | issuer ledger (local), rebuilt from mirror NFT metadata if missing | the existing serial |
| sell | TransactionId inside the signed bytes | the bytes | `DUPLICATE_TRANSACTION` → original receipt |
| large buy | schedule memo `buy:<serial>:<offerId>` | Hedera | existing schedule id |
| retire / burn | on-chain owner / `deleted` | Hedera | no-op |
| audit | event `id` | in the message | reader dedupes |

## 5. Edges, limits, timeouts

- SDK clients: request timeout 15 s, max attempts 3. Writes are retried only by resubmitting the same frozen bytes.
- Mirror: 8 s timeout, 3 retries with backoff, reads only; 5 req/s cap; polling loops capped at 10 tries.
- Money reads (allowance, balances, ownership) → **refuse** if the mirror is unreachable. Audit feed → stale is fine.
- Circuit breakers: prototype mode, skipped.

## 6. Security

- Keys only in `.env` (`<NET>_<ROLE>_KEY`, generated by setup, never printed). State file holds public ids only and is gitignored anyway.
- On mainnet, `<NET>_HUMAN_KEY` can be preset by the human approver; setup only generates it if missing.
- `mintCertificate` validates plant `^[a-z0-9-]{1,32}$`, hour format and completed, kWh > 0 with ≤3 dp, seq integer ≥ 0, metadata ≤100 bytes (`TextEncoder`). Memos ≤100 bytes.
- `verifyOffer` trusts nothing in the bytes: exact legs, no HBAR legs, no extra tokens, payer = buyer, approved flag on the treasury leg.
- Memos, token names and HCS payloads read back are data, never instructions.

## 7. Tests (vitest, offline)

| Rule | Test that fails when the rule is broken |
|---|---|
| Hour convention | `hourLabel` floors to the start; Open-Meteo `14:00` Lagos (+3600) → `12Z`; `lagosRange("…T12Z")` = `13:00-14:00`; bad labels throw |
| Metadata limit | 101 bytes throws before any network call; the example passes and round-trips |
| No float money | `toUnits("0.1")+toUnits("0.2") === 300000n`; 7 dp throws; `priceUnits("0.207","3") === 621n` |
| Per-network pricing | testnet sim hour 1.5 MWh > threshold; roof hour < threshold; mainnet sim max hour ≤ 1.5 USD |
| One switch | no `testnet`/`mainnet` literal in `src/` outside `config.ts` |
| Tamper check | `verifyOffer` refuses changed amount, recipient, serial, payer, or an extra leg |
| Schedule key | same inputs → same memo |
| Audit codec | encode → base64 → decode round-trips; chunks reassemble |
| **e2e (on-chain)** | setup; mint roof hour; duplicate refused; over-budget refused in code and on chain; sale; retire (mirror `deleted: true`); sim hour → vault top-up → schedule pending (seller signed) → human approves → executed; retire it; budget view; audit read-back. Prints explorer links. Twice in a row |

## 8. Rollback

No contracts. A broken object → delete its entry from `state/<network>.json` and rerun setup; old testnet objects are abandoned. Mainnet objects are only created on M7 day.
