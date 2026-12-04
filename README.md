# Cleanhour

A market on Hedera where AI agents issue, buy and retire **hourly** clean-electricity certificates. ENS names (Sepolia, ENSv2) serve as agent identities, and one real Lagos rooftop is a seller.

Built for ETHGlobal Agentic Markets. Work in progress.

> Certificates are demo attestations, not accredited registry certificates.

## Agents

- **Issuer**: runs physics checks on meter readings, mints certificates, charges fees over x402.
- **Seller**: one service for all plants (two simulated on real weather, one real roof).
- **Buyer**: a Lagos data center agent that chases clean hours under a naira budget.

## Layout

```
packages/   shared libraries (hedera, market, ens)
apps/       seller, issuer, buyer, web
scripts/    end-to-end runs
```

## Setup

```
pnpm install
cp .env.example .env   # fill in values
```

## Web interface

`apps/web` is the dashboard judges and operators use: Overview, Hours (7 x 24 grid with an hour panel), Plants, Decisions, Certificates (trace from reading to sale), Controls (budget, caps, buys waiting for a signature) and Audit.

```
pnpm web          # dev server on http://localhost:3000
pnpm web:build    # production build
pnpm --filter @cleanhour/web test
```

What is real and what is not:

- **Testnet when connected.** `apps/web/lib/data.ts` reads the meter, market and audit topics from the Hedera testnet mirror node (public ids only, cached 30 s) and builds the same screens from them. Each id opens HashScan. A message counts only if the right agent's account paid for it, so a forged reading, offer or audit entry never shows. Hours the buyer did not run for are shown as dirty and say so.
- **Sample data otherwise.** Without ids, `apps/web/lib/sample.ts` builds a week from invented weather using the agents' own rules. Every screen says "Sample data", and sample ids never link to HashScan. If testnet is set but can't be read, the screens fall back to sample data and say why.

To connect testnet, give the web app the public ids that `pnpm setup` wrote to `state/testnet.json` (no keys are in that file):

```
# local: apps/web/.env.local
CLEANHOUR_STATE_FILE=../../state/testnet.json

# a deploy: the file's contents as one line
CLEANHOUR_TESTNET_STATE={"accounts":{...},"usdToken":"0.0.x","collection":"0.0.x","topics":{...}}
```

`CLEANHOUR_SOURCE=sample` forces sample data.

The landing page (`/`) is public. The app pages need sign-in with Privy (email, Google or a wallet; a wallet is made for people who have none). The server checks Privy's access token against Privy's public keys, so no Privy secret is stored. Set the public app id where the app runs:

```
PRIVY_APP_ID=<your Privy app id>
```

Without it, `/login` says sign-in is not set up and offers a labelled demo.
- `roof-lagos` is the only real plant; `solar-sim` and `wind-sim` are simulated. The roof's public location is the rounded 6.51, 3.25 in Lagos.
- The interface never holds a key. A large buy is signed from the operator console (`pnpm approve <scheduleId>`).

## How a certificate is issued

1. **Reading.** Every hour the seller posts each plant's reading to that plant's meter topic on Hedera (HCS). Only the seller's key can post there. `roof-lagos` is a real rooftop (DeyeCloud 5-minute power frames, integrated over the hour). `solar-sim` (Epe) and `wind-sim` (offshore Lagos) are simulated from real Open-Meteo weather.
2. **Request.** The seller asks the issuer to certify hours, paying 0.0003 USD per request over x402 (USD token on Hedera). It sends only pointers: plant, hour and the reading's meter sequence number. The fee settles before the issuer does any work, so nothing is minted unless the fee landed.
3. **Checks.** The issuer reads the reading from the meter topic itself, then checks it against physics, using its own Open-Meteo data for the plant's location:
   - Solar: average kW ≤ capacity × (sunlight W/m² / 1000) × 1.3 + 0.05 kW. At night the sunlight term is zero, so night "solar" is rejected.
   - Wind: average kW ≤ capacity × power curve(wind speed at 80 m) × 1.3 + 0.05 kW.
   - It also rejects output over capacity, a reading posted before its hour ended, a meter reading already used, and a second reading for an hour already certified.
4. **Mint.** A passing hour becomes one NFT, `<plant>:<hour>:<kWh>kWh:<meterSeq>`, delivered to the seller. A failing hour is not minted, and the reason goes to the issuer's audit topic. The fee is kept either way.

Hours are UTC and labelled by their start (`2026-12-04T12Z` = 12:00-13:00 UTC = 13:00-14:00 Lagos).

### When the seller pays for issuance

Each plant keeps a queue of completed hours that had real output (an hourly average of 50 W or more) and haven't been sent yet.
- It sends up to 6 queued hours in one request (one fee) once they are worth at least 3 × the fee, or once 6 are waiting.
- At the end of the Lagos day it sends what is left if that is worth at least the fee. Otherwise it skips those hours and logs why.

Certificate value = kWh × the configured price (USD per MWh). Every send and skip is logged to the seller's audit topic.

### x402 facilitators

The issuer settles fees through a facilitator, which pays the Hedera transaction fee. At startup it tries an ordered list and uses the first whose `/supported` lists the network:

| Network | 1st | 2nd |
|---|---|---|
| testnet | x402.org | our own (`apps/facilitator`) |
| mainnet | Launa | our own |

Our own facilitator (`pnpm facilitator`) runs on localhost with a dedicated fee-payer account. It settles only Cleanhour payments: the USD token, to one of our accounts, up to 1 USD each. `FACILITATOR=own` forces it. Every settlement logs which facilitator settled it.

Before a run, the seller estimates the HBAR it will cost (about 0.45 HBAR per certificate, plus topic messages and settlements) and refuses to start if an account is short.

## The market

Everything between the seller and the buyer goes through one HCS **market topic**. They never call each other.

1. **Offer.** For each certificate it holds, the seller posts `{offerId, plant, zone, hour, serial, kWh, priceUSD, expiry}`.
   - **Pricing rule (by its own supply):** an hour below 50 % of that plant's best hour so far that Lagos day is scarce and priced ×1.25; otherwise the base price (3 USD/MWh). Price = kWh × USD/MWh, rounded up.
   - Offers are spot only (an hour that has already been certified) and expire after 24 h.
2. **Supply feed.** The buyer pays the issuer 0.0001 USD per call (x402 on Hedera) for `GET /supply?zone=NG-LAGOS&from=&to=`: certificates the seller still holds, each with a live offer that matches the certificate's own data.
3. **Accept → sale.** The buyer posts `accept {offerId}`. The seller replies on the topic with the sale transaction it has signed (NFT seller → buyer, USD treasury allowance → seller). Those bytes are frozen for one node and expire 120 s after their valid start. The buyer checks every leg before adding its own signature, so posted bytes can't be used for anything else.
4. **Large buys** (over 1.00 USD) are paid from the 2-of-2 vault through a scheduled transaction. The seller checks the schedule's contents before co-signing, and it executes only after the human signs (`pnpm approve <scheduleId>`).

Readers accept a market message only from the agent allowed to send that type (checked against the account that paid for the message, not a field in it).

### The buyer's budget

The budget is set in naira. Once per Lagos day the buyer pays CoinGecko's x402 API (0.005 USDC on Base) for USDC/NGN and HBAR/USD. Its daily cap is the naira budget ÷ the rate, set as the treasury's HTS allowance (the on-chain ceiling).

**One budget:** certificate purchases, supply-feed fees and Base calls (the rate call, the LLM) all count against the same daily cap. Every buyer step writes one `book` entry to its audit topic: cap, purchases, supply fees, Base calls, remaining.

The LLM (opencheap over x402 on Base) only explains decisions already made in code. Its text is logged as data, and when it fails the buyer logs "llm unavailable" and carries on.

`pnpm replay 2026-12-03 --minutes 12` runs a whole Lagos day on a simulated clock, with every transaction real.
