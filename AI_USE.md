# AI use

How AI tools were used to build Cleanhour, updated each milestone.

| Milestone | Tool | Where | Share of the work |
|---|---|---|---|
| Planning (pre-hack) | Claude | Idea brief, design doc, tool-check scripts against Hedera, ENS, Deye and x402 | Drafting and research; decisions and review by the team |
| M0 Setup | Claude Code (Claude Opus 5.5) | Workspace skeleton, README stub, `.env.example`, this file | Most of the files; reviewed and committed by the team |
| M1 Hedera core | Claude Code (Claude Opus 5.5) | Design note (approved and amended by the team), `packages/hedera` (config, hour/money helpers, accounts, certificates, atomic sale with leg-by-leg checks, budget, scheduled 2-of-2 approval, retirement, HCS audit), unit tests, `scripts/setup.ts`, `scripts/e2e.ts`, `scripts/approve.ts` | Most of the code; the team set the account roles, hour convention and pricing rules, and reviewed the result |
| M2 Readings + issuer | Claude Code (Claude Opus 5.5) | Design note (approved and amended by the team), `packages/energy` (Open-Meteo, physics checks, sims, Deye frame integration), x402 issuer endpoint, seller service with batching rule, tests, testnet replay | Most of the code; the team set the physics formula, replay day, fee and batching rule |
| M2 follow-up (facilitators, fee, pre-flight) | Claude Code (Claude Opus 5.5) | Ordered facilitator choice, our own Hedera x402 facilitator (`apps/facilitator`), settle-before-mint, HBAR pre-flight check, replay at the new fee | Most of the code; the team chose the facilitators, fee and pre-flight rule |
| M3 Market + paid calls | Claude Code (Claude Opus 5.5) | Design note (approved and amended by the team), `packages/market` (offers, supply view, pricing rule), `packages/paid` (Base x402 client, CoinGecko rate, LLM explain), issuer `/supply`, seller offers and sale handshake on HCS, buyer daily book and spot/large buys, replay clock, tests | Most of the code; the team set the pricing rule, budgets, the HCS-only handshake and the one-budget rule |
| M4 ENS on Sepolia | Claude Code (Claude Opus 5.5) | Design note (approved and amended by the team), `packages/ens` (ENSv2 setup with one resolver per agent, ENSIP-26/28/31 records, HCS-14 UAIDs, UniversalResolver reads), meter-key delegation and isolation test, seller last-reading updates, tests | Most of the code; the team chose the per-plant keys, record set and funding |
