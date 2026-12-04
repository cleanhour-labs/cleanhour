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
