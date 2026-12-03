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
