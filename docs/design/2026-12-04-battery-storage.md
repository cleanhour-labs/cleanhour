# Design: battery storage certificates (stretch)

- **Tier:** 3 (new agent, mints and burns, payments). **Prototype mode** as before.
- **Goal:** a battery agent shifts clean energy in time *honestly*: it buys midday certificates, the issuer **retires them as "charged into storage"** and credits the battery's state of charge (SoC); in evening hours the issuer mints **storage-discharge certificates** only within what the battery can physically deliver. Nothing is resold: a noon certificate can only ever cover noon, and the evening certificate is new delivered energy backed by consumed (burned) charge.
- **Done when** a replay shows charge → SoC → discharge certificates the buyer verifies and buys, and the 18:00 job hour (no wind/solar can cover it) becomes clean.

## 1. Components

| Component | Interface | Owns |
|---|---|---|
| config | plant `battery-sim`: `tech: "storage"`, `capacityKwh`, `maxKw` (charge and discharge per hour), `efficiency`, zone NG-LAGOS, location "Lagos" (rounded) | — |
| setup / ENS | account role `battery` (USD + collection associated, seeded with USD), audit topic; `battery.cleanhour.eth` with `tech=storage`, `capacity-kwh`, `max-kw`, `efficiency`, `grid-zone`, `hedera-account`, consent, UAID | — |
| issuer `POST /storage/charge` (x402 fee) | `{serials[]}` → checks, pulls the certificates from the battery (NFT allowance), burns them, credits SoC | **storage ledger** `state/<net>-storage.json` (SoC timeline), rebuilt from the issuer audit topic if missing |
| issuer `POST /storage/discharge` (x402 fee) | `{hour, kWh}` → checks against the ledger, posts `storage.discharge` to the issuer audit topic, mints ≤100 kWh certificates to the battery | — |
| `apps/battery` | charge rule (midday), discharge rule (evening), offers on the market topic at a storage premium | battery book |
| buyer | storage offers verified like any offer, plus provenance (below) | — |

```
midday:  battery buys solar certs on the market ─► approve NFT allowance (Agent Kit) ─► POST /storage/charge
         issuer: pull ─► burn (memo "charge:battery-sim:<hour>") ─► SoC += kWh × efficiency ─► audit storage.charge
evening: battery POST /storage/discharge {hour, kWh}
         issuer: kWh ≤ maxKw, kWh ≤ SoC at that hour ─► audit storage.discharge (seq S, sources = charge records)
                 ─► mint "battery-sim:<hour>:<kWh>kWh:S.<n>" ─► battery offers them (premium) ─► buyer verifies, buys
```

## 2. Decisions to confirm

1. **Sizes (testnet):** 600 kWh capacity, 300 kW max charge/discharge, round-trip efficiency 0.88. Mainnet scaled like the sims (×0.375: 225 kWh, 112.5 kW).
2. **The issuer is the only source of truth for SoC.** Charge credits `kWh × efficiency` (stored deliverable energy). Discharge at hour *h* requires: *h* complete, *h* after the charged hours it draws on, `kWh ≤ maxKw`, `kWh ≤ SoC just before h`, one discharge per hour. Charge requires: certificates held by the battery and approved to the issuer, not `battery-sim` certificates (no recharging storage certs), per charged hour ≤ `maxKw`, SoC after ≤ `capacity × efficiency`. Sources are drawn first-in-first-out and listed on each `storage.discharge` event.
3. **Provenance the buyer checks** for a storage certificate: ENS `battery.cleanhour.eth` (zone, account, consent); the certificate's `meterSeq` is the issuer audit sequence number of its `storage.discharge` event (sender = the issuer's account), whose hour and kWh match; every charge source it lists is **burned** on the mirror and was charged in an earlier hour; discharged kWh ≤ `maxKw`. No weather check (storage).
4. **Battery rules (deterministic):** charge in the sunniest midday hours (day-ahead forecast) at up to `maxKw` from the cheapest normal-priced offers until full; discharge from 18:00 Lagos at `maxKw` until empty. Price discharge certificates at **base × 1.6** (covers the 12 % loss, the charge cost and a margin; evening scarcity).
5. **Payments:** the battery pays the seller from its own USD (the sale's payer leg is a plain transfer, not an allowance), and pays the issuer the issuance fee per storage call over x402. NFT allowances to the issuer are granted with the Hedera Agent Kit (`approve_nft_allowance_tool`, audited by its hook).
6. **Coverage target (checked offline on 3 Dec):** with ₦11,000 the **budget, not supply, is the limit**: the battery makes the 18:00 job hour coverable (~$1.75, needs approval) but it would displace ~5 base hours. More than 21/24 needs **(a) a budget ≈ ₦17,000 and (b) the human approving each large buy during the day** (one waits at a time): then **24/24 with the battery vs 23/24 without**. Without approvals it stays 21/24 either way. Proposed: keep ₦11,000 as the default; run the battery demo with `--budget 17000` and approvals live (live mode), and say exactly this in the README.

## 3. Failure, idempotency

| Step | Key | Twice / fails |
|---|---|---|
| charge | per serial in the storage ledger | already credited → duplicate; pulled but not burned → burn on retry; pull refused → nothing credited |
| discharge | `(battery-sim, hour)` | already minted → duplicate (same serials); `storage.discharge` posted but mint failed → mint on retry, same seq |
| SoC | issuer ledger, rebuilt from its audit topic | the battery's own audit is never used |

## 4. Tests

| Rule | Test |
|---|---|
| SoC | charge 300 → SoC 264; discharge 300 refused, 264 allowed; capacity and rate limits; discharge before the charge hour refused |
| No recharging | a `battery-sim` certificate in a charge request → refused |
| Provenance | buyer rejects a storage cert whose discharge event is missing, names another hour/kWh, or lists an unburned source |
| Honesty | charge certificates are burned (never resold); discharged total ≤ charged × efficiency |
| **Replay** | 3 Dec: charge at midday, discharge certificates at 18:00+, buyer buys them; with `--budget 17000` and approvals, 18:00 job hour clean |

> **Status:** approved by the team; built (see below).

## Approved 4 Dec with changes, and changes made during the build

- Sizes approved (mainnet ×0.375). Price base ×1.6 approved; each offer logs break-even ×1.14 and margin ×0.46 (battery audit `storage.offer`).
- Option (b): `--budget <NGN>` per run (default stays ₦11,000 for the budget-stop beat); the battery demo runs at `--budget 17000` with live approvals (`pnpm approve-buy`). "One large buy waits at a time" is NOT relaxed. The run prints its budget first; the end-of-day summary shows the same day with and without the battery and names the hours storage covered.
- Agent Kit `approve_nft_allowance_tool` for the charge; the issuer pulls the approved serials, burns them and credits SoC in one flow; a refused charge moves nothing.
- **Built:** an hour's cover can mix wind and storage, so a large buy can carry several sellers in one scheduled transfer; each seller co-signs after checking only its own legs (`checkMyScheduledLegs`), the human's approve script checks every leg (`checkScheduledLegs`). Spot buys are one transfer per seller. The battery discharges before the buyer's step and charges after it (the buyer gets first pick). Market messages: offers/sales/co-signs/declines from the seller or the battery (storage offers only from the battery), accepts from the buyer or the battery.
