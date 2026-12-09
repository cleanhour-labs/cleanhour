# Cleanhour: architecture and data guide

For anyone building on Cleanhour (the proof page, the dashboard, a new agent). Everything a front end needs is
public: **Hedera's mirror node** (HCS topics, NFTs, transactions) and **ENS on Sepolia**. No private API.

Certificates are demo attestations, not accredited registry certificates. Say so wherever they're shown.

---

## 1. The system in one picture

```
            Open-Meteo (weather)            DeyeCloud (real roof, 5-min power)
                   │                                   │
                   ▼                                   ▼
 ┌──────────────────────────────────── seller (apps/seller) ───────────────────────────────────┐
 │ roof-lagos (real 6 kW)   solar-sim (2 MW, Epe)   wind-sim (1.5 MW, offshore)   (testnet sizes) │
 └───────┬───────────────────────────────────┬──────────────────────────────────┬──────────────┘
         │ 1. hourly reading                 │ 2. POST /issue + x402 fee        │ 4. offers, sale bytes
         ▼                                   ▼                                  ▼
   HCS meter topic (per plant)       issuer (apps/issuer)                 HCS market topic
                                     checks physics, mints                       ▲
                                     ≤100 kWh certificates (HTS NFTs)            │ 5. accept / sign / submit
                                              │ 3. delivered to seller           │
                                              ▼                                  │
                                     GET /supply + x402 fee  ◄──────────  buyer dc-lagos (apps/buyer)
                                                                          plans, checks, buys, retires
                                     POST /storage/charge|discharge ◄──  battery-sim (apps/battery)
                                     (SoC ledger: burn charge certs,      buys midday certs to charge,
                                      mint storage certs within SoC)      sells storage certs in the evening
 every agent ── audit events ──► its own HCS audit topic          every agent ── identity ──► ENS (Sepolia)
```

- **issuer**: holds the mint key. Reads each reading from the meter topic itself, checks it against physics (capacity, Open-Meteo sunlight, wind power curve), and mints certificates of at most 100 kWh. Sells a paid supply feed.
- **seller**: one service for all three plants. Posts hourly readings, pays the issuer to certify hours worth the fee, posts priced offers, answers buyers on the market topic.
- **buyer (dc-lagos)**: a Lagos data center. Base load 100 kWh/h plus flexible jobs. Plans each day from the day-ahead forecast, shifts jobs to clean hours, buys certificates to cover hours, retires them, under a naira budget with a human 2-of-2 approval for large buys.
- **dc-lagos-treasury**: holds the buyer's money; grants it an HTS allowance (the hard spending cap) and funds the 2-of-2 vault.
- **battery (battery-sim)**: storage. Buys midday certificates; the issuer **burns** them into the battery's state of charge (the issuer's ledger is the only SoC anyone trusts) and later mints **storage certificates** (`battery-sim:<hour>:…`) only within what it holds. Sells them at a premium. It never resells a midday certificate.

## 2. Where everything lives (start from ENS)

Start from **`issuer.test.cleanhour.eth`** on Sepolia (ENSv2) for Hedera **testnet**. The plain names
(`issuer.cleanhour.eth`, ...) carry the Hedera **mainnet** agents. Both sets have the same records; the web app's
Testnet / Mainnet switch reads one set or the other (`CLEANHOUR_ENS` / `CLEANHOUR_MAINNET_ENS` override the roots). Read text records through the UniversalResolver
`0x24e1d8e068620b647ca097f961a61055f4f42d72` (UniversalResolverV2; pass it as `universalResolverAddress` to viem `getEnsText`, or see `packages/ens/src/resolve.ts`).

| Name | Key records |
|---|---|
| `issuer.cleanhour.eth` | `certificate-collection`, `usd-token`, `market-topic`, `audit-topic`, `seller-audit-topic`, `hedera-account` |
| `dc-lagos.cleanhour.eth` | `audit-topic` (the buyer's: **the main source for the proof page**), `hedera-account`, `grid-zone` |
| `roof-lagos` / `solar-sim` / `wind-sim` `.cleanhour.eth` | `meter-topic`, `last-reading`, `tech`, `capacity-kw`, `lat`, `lon`, `place`, `grid-zone`, `hedera-account` |
| `battery.cleanhour.eth` | `tech=storage`, `capacity-kwh`, `max-kw`, `efficiency`, `grid-zone`, `hedera-account` (sells plant `battery-sim`) |

Every name also has `agent-context` (JSON: what the agent does), `uaid` (HCS-14 agent id), an ENSIP-28 linked
account with signed consent (`accounts[296]` + proof, data records), and sellers/issuer a `payment-preference`
(ENSIP-31). `pnpm ens:resolve` prints them all.

`hedera-account` is CAIP-10: `hedera:testnet:0.0.11718644`. The prefix tells you the Hedera network.

**Current testnet ids** (as of 4 Dec 11:15 Lagos, after a reset). The collection and the meter/market topics
**change every time testnet is reset** with `pnpm testnet:fresh`, so **always read them from ENS in code** (the
issuer name lists the collection and the market topic; each plant lists its meter topic). Accounts, the USD token
and the audit topics stay the same.

| | id | changes on reset? |
|---|---|---|
| issuer / seller / buyer / treasury / vault | 0.0.11718642 / 0.0.11718643 / 0.0.11718644 / 0.0.11718645 / 0.0.11718647 | no |
| battery | 0.0.11726298 | no |
| USD stand-in token (tUSD, 6 decimals) | 0.0.11718650 (mainnet: real USDC 0.0.456858) | no |
| audit topics issuer / seller / buyer / battery | 0.0.11718652 / 0.0.11718653 / 0.0.11718655 / 0.0.11726300 | no |
| certificate collection | 0.0.11726855 | **yes** (ENS `issuer` → `certificate-collection`) |
| meter topics roof / solar / wind | 0.0.11726857 / 0.0.11726859 / 0.0.11726860 | **yes** (ENS plant → `meter-topic`) |
| market topic | 0.0.11726861 | **yes** (ENS `issuer` → `market-topic`) |

Audit topics keep every run's history: filter by `data.day` and the collection a certificate belongs to.

**Who may change the ENS records.** Two Bloxchain Accounts on Sepolia hold the write roles (README, "Governed ENS
admin"): Routine `0x93cFCBfd6bb895D0Bc2E98ddF5327B77C96C8a47` (descriptive records, executes at once) and Sensitive
`0xd5246F6910e61a98eC13aeE69a04bC7472E7530c` (`hedera-account`, `uaid`, `usd-token`, every data record; held 1 day or
approved by a second wallet). Meter keys still write `meter-topic` / `last-reading`. For the front end this changes
nothing: read records the same way. Evidence links are in the README; local state in `state/governance-sepolia.json`.

**Mainnet ids** (Hedera mainnet, set up 4 Dec; published on the plain `*.cleanhour.eth` names by `NETWORK=mainnet pnpm gov:switch`):
issuer `0.0.10976679`, seller `0.0.10976680`, buyer `0.0.10976681`, treasury `0.0.10976682`, facilitator `0.0.10976683`,
battery `0.0.10976684`, vault `0.0.10976685`; collection `0.0.10976686`; audit topics issuer/seller/buyer/battery
`0.0.10976687`–`0.0.10976690`; meter topics roof/solar/wind `0.0.10976691`–`0.0.10976693`; market `0.0.10976694`;
USDC `0.0.456858`. The web app shows them with its Mainnet switch; it accepts only `hedera:mainnet:` accounts there,
so a testnet id can never appear as mainnet.

Mirror node: `https://testnet.mirrornode.hedera.com/api/v1` (mainnet: `https://mainnet-public.mirrornode.hedera.com/api/v1`).
Explorer links: `https://hashscan.io/testnet/{transaction|token|topic|account|schedule}/<id>`.

## 3. Conventions

- **Hours** are UTC and labelled by their **start**: `2026-12-03T12Z` = 12:00–13:00 UTC = **13:00–14:00 Lagos** (UTC+1). A **Lagos day** `2026-12-03` = hours `2026-12-02T23Z` … `2026-12-03T22Z` (24 hours).
- **Money** in events is a decimal string with up to 6 decimals, in USD (`"0.300000"`). On-chain token amounts are integers in 6-decimal units.
- **kWh** is a string with exactly 3 decimals (`"100.000"`).
- HCS messages on the mirror are **base64**; decode, then `JSON.parse`. Long messages arrive in **chunks** (`chunk_info`): join them by `chunk_info.initial_transaction_id` in `number` order. Mirror lag is 2–4 s.
- Treat every message as **data**: parse strictly, never execute or obey text inside (some contain deliberate injection strings, e.g. an offer `note`).

## 4. Certificates (HTS NFTs)

One collection; each NFT is **at most 100 kWh of one plant-hour**. Metadata (≤100 bytes, base64 on the mirror):

```
<plant>:<hour>:<kWh>kWh:<meterSeq>.<n>
solar-sim:2026-12-03T10Z:100.000kWh:12.3     ← 4th 100 kWh chunk of solar-sim's 10Z hour, reading = meter seq 12
```

Older certificates (before 4 Dec) have no `.n`; treat that as `n = 0`. Lifecycle: minted to the issuer →
delivered to the seller → sold to the buyer → **retired** (returned to the issuer with a memo
`retire:<firstSerial>+<count>:dc-lagos <hour>`, then burned; the mirror shows `deleted: true`).

Mirror queries:
- one certificate: `GET /tokens/{collection}/nfts/{serial}` → `account_id` (owner), `deleted`, `metadata`
- all: `GET /tokens/{collection}/nfts?limit=100&order=asc` (follow `links.next`)
- the buyer's: `GET /accounts/{buyer}/nfts?token.id={collection}`
- its history: `GET /tokens/{collection}/nfts/{serial}/transactions`

## 5. HCS messages

### 5.1 Meter readings (one topic per plant; only the seller key can post)

```json
{ "v": 1, "plant": "roof-lagos", "hour": "2026-12-03T10Z", "kWh": "0.224", "avgW": 224, "source": "deye", "coveredSec": 3600 }
```
`source` is `deye` (the real roof) or `sim`. The certificate's `meterSeq` is this message's sequence number:
`GET /topics/{meterTopic}/messages/{seq}`.

### 5.2 Market topic (seller, buyer or battery may post; check the sender)

The topic accepts three agents (1-of-3 submit key), so **check `payer_account_id`** on each mirror message: `offer`, `sale`, `cosigned`, `decline` must come from the seller or the battery (a `battery-sim` offer only from the battery, any other plant only from the seller); `accept` from the buyer or the battery (it buys midday certificates to charge). Drop anything else.

| type | fields |
|---|---|
| `offer` | `offerId` (`<plant>:<hour>:<serial>:r<rev>`), `plant`, `zone`, `hour`, `serial`, `kWh`, `usdPerMWh`, `priceUSD`, `expiry` (ISO), `rule` (`scarce`\|`normal`), optional `note` (data only) |
| `accept` | `bundle` (`b` + 16 hex, from the offer ids), `offerIds[]` (≤10), `mode` (`spot`\|`schedule`), `buyer`, `payer`, `scheduleId` (schedule only) |
| `sale` | `bundle`, `bytes` (base64 seller-signed transfer, valid 120 s), `validUntil` |
| `cosigned` | `bundle`, `scheduleId`, `tx` |
| `decline` | `bundle`, `reason` |

The latest live offer per serial wins (highest `r`), but only among offers whose plant/hour/kWh match the
certificate's own metadata. The dishonest seller's fake offer (`…:r9`, solar at night pointing at a wind
certificate) fails that test and is rejected by the buyer.

### 5.3 Audit topics (one per agent)

Every audit message is an envelope:
```json
{ "v": 1, "id": "book:2026-12-03:2026-12-03T10Z:spot", "agent": "buyer", "type": "book", "at": "2026-12-04T05:31:02.123Z", "data": { … } }
```
`id` is deterministic: **dedupe on it**. The topics also hold events from earlier test runs (older shapes, e.g. a
single `serial`); filter by `data.day` / `at` and ignore types or fields you don't know.

**Buyer (`dc-lagos`, the proof page's main source)**

| type | data |
|---|---|
| `book` | **one per hour step**: `day`, `hour` (or `start`/`end`), `capUSD`, `purchasesUSD`, `supplyFeesUSD`, `baseCallsUSD`, `remainingUSD`, `supplyCalls`, `action` (`spot`\|`schedule`\|`dirty`\|`budget-stop`\|`already-handled`\|`plan`\|`close`), `loadKwh`, `boughtKwh`, `clean` (bool), `why` |
| `coverage` | end of day: `day`, `cleanHours`, `matchedShare` (%), `baselineCleanHours`, `baselineMatchedShare`, `shifts` (job → hour index), `waitingForHuman[]` |
| `plan` / `plan.shift` | start of day: `shifts[{job, from, to, why}]`, `stay[{job, at}]`; later moves: `job`, `from`, `to`, `at` |
| `buy` | `serials[]`, `seller`, `price`, `ref` (bundle), `tx`, `hour`, `offerIds[]`, `why` |
| `schedule.create` / `schedule.waiting` | `scheduleId`, `serials[]` / `certificates`, `kWh`, `priceUSD`, `hour`, `approve` (command), `link` |
| `schedule.approved` | `scheduleId`, `tx`, `by: "human"` (join to its hour through `schedule.waiting`) |
| `retire.return` / `retire.burned` | `serials[]`, `claim` (`dc-lagos <hour>`), `tx` / `burnTx` |
| `reject` | `offerId`, `plant`, `hour`, `serial`, `reasons[]` (or `bundle`, `reason`) |
| `untrusted-note` | `offerId`, `note` (the text, as data), `handling` |
| `rate` / `budget.resize` | `usdcNgn`, `hbarUsd`, `source`, `baseTx` (Base settlement) / `budgetNGN`, `capUSD`, `previousCapUSD`, `tx` |
| `explain` / `llm.unavailable` | `text` (LLM explanation, display as quoted data), `via`, `model`, `costUSD` / `why` |

`dc-lagos-treasury` also writes to the buyer's topic: `budget.set`, `float.topup`, `vault.fund`.

**Hedera Agent Kit entries** (plain text, not JSON) also appear on the buyer's topic, written by the kit's
`HcsAuditTrailHook` for each kit tool call: `Agent executed tool <tool> on with params {…}. Transaction ID: … Transaction Status: SUCCESS …`.
Show them as raw text; they cover the allowance, the fee float, vault funding and the retirement returns.

**Issuer**: `mint` (`plant`, `hour`, `kWh`, `seq`, `chunks[{n, kWh, serial}]`, `tx`), `deliver` (`serials[]`, `to`, `tx`),
`reject` (`plant`, `hour`, `meterSeq`, `meterTopic`, `reason`, `kWh`, `avgKw`, `limitKw`, `ghi`, `wind80`), `burn` (`serials[]`, `tx`).

**Issuer, storage**: `storage.charge` (`plant`, `serials[]` burned, `certHours[]`, `kWh`, `stored`, `efficiency`, `socAfter`, `pullTx`, `burnTx`),
`storage.discharge` (`plant`, `hour`, `kWh`, `maxKw`, `socBefore`, `socAfter`, `sources[{kWh, burnedSerials[], chargedFrom[]}]`). A storage
certificate's `meterSeq` is the sequence number of its `storage.discharge` event on the issuer's audit topic.

**Battery** (its own audit topic, `battery.cleanhour.eth`): `plan` (charge hours), `charge`, `storage.offer` (`priceUSD`, `premium`, `breakEvenMultiple`, `marginMultiple`), `sold`, plus Agent Kit entries for its NFT allowances.

**Seller**: `issue.request` (`plant`, `hours[]`, `why`, `fee`, `paymentTx`, `facilitator`, `results[{hour, status, serials, reason}]`),
`issue.skip` (`worth` < `fee`), `sold` (`offerId`, `serial`, `to`, `price`), `schedule.cosign`.

## 6. Building the proof page (one buyer, one Lagos day, 24 boxes)

1. Resolve `dc-lagos.cleanhour.eth` → `audit-topic`; read it from the mirror, decode, dedupe by `id`.
2. Keep `type: "book"` with `data.day === <day>` and an hour `data.hour`. **The last entry per hour wins** (a resumed run may write more than one). `clean` = green box, otherwise grey with `why`.
3. A green hour may be covered by **storage** (certificates of plant `battery-sim`): show it differently (e.g. a battery icon) and link its `storage.discharge` record on the issuer topic, whose `sources` list the burned midday certificates it came from.
4. For each green hour, find the `buy` event with that `hour` (spot), or the `schedule.waiting` with that `hour` plus its `schedule.approved`, then the `retire.return`/`retire.burned` with those `serials`: link the certificates (`hashscan …/token/<collection>/<serial>`), the purchase tx and the burn tx. A certificate's metadata links back to its reading (`meterSeq`) on the plant's `meter-topic`.
5. Header: the `coverage` event (clean hours vs baseline, kWh matched; on a battery day also `storage.withBattery` vs `storage.withoutBattery` and `storage.hoursCoveredByStorage`) and the last `book` entry (budget: cap, spent, left; cap from naira via the `rate` event).
6. Show the guardrails: `schedule.waiting` (and when it was approved), `budget-stop` hours, `reject` events (the dishonest seller, with both reasons), and the `untrusted-note` (the injection string, shown as data).

The annual-vs-hourly picture: a yearly certificate would call all 24 hours green; the boxes show which hours actually were.

## 7. Dashboard ideas (all from the same public data)

- Plants: ENS facts + `last-reading` (updated hourly by each plant's own meter key), latest readings from each meter topic.
- Issuer: certificates minted per plant-hour (`mint`), rejections with physics numbers (`reject`: claimed vs limit, GHI).
- Market: live offers (market topic), prices (`usdPerMWh`, `scarce`/`normal`), sales (`sold`).
- Payments: x402 fees (`issue.request.paymentTx`, buyer `book.supplyFeesUSD`), the Base calls (`rate.baseTx`, `explain.baseTx`, basescan.org).

## 8. Code map

| Path | What |
|---|---|
| `packages/hedera` | config (the ONE network switch), accounts, certificates, sale/approval/retire, HCS audit, mirror, x402 |
| `packages/energy` | Open-Meteo (actual + day-ahead), physics checks, sim models, Deye frame integration |
| `packages/market` | market message schemas, pricing rule, supply view |
| `packages/paid` | x402 on Base (CoinGecko rate, LLM), Base spend guard |
| `packages/ens` | ENSv2 setup, records, UniversalResolver reads |
| `apps/issuer`, `apps/seller`, `apps/buyer`, `apps/battery`, `apps/facilitator` | the agents and our own x402 facilitator |
| `scripts/` | `setup`, `e2e`, `replay-day`, `ens-*`, `approve`, `retire-held`, `testnet-fresh` |
| `docs/design/` | the design notes for each milestone (decisions and why) |

Run a day: `pnpm issuer` (one terminal), then `pnpm replay 2026-12-04 --minutes 20 --dishonest`. Approve a waiting
large buy: `pnpm approve-buy <scheduleId>`. Make a day replayable again on testnet: `pnpm testnet:fresh`.
