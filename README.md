# Cleanhour

**A company can't prove it ran on clean power at a given hour.** Today's certificates are annual, so a company can buy June's sunshine to cover December's nights, and small producers like a Lagos rooftop can't sell their clean hours at all. Cleanhour is a market on Hedera where agents check every hour of real generation against the weather, mint it as a certificate, and buyer agents with a budget buy clean hours as they happen.

Built for ETHGlobal Agentic Markets. Live at [cleanhour.kingizie.tech](https://cleanhour.kingizie.tech).

> These are hourly proofs, not accredited registry certificates (I-RECs). An accredited issuer could take the issuer agent's place.

## How to test

**1. On the live site, the full testnet flow (no setup, test money only).**
Open [cleanhour.kingizie.tech](https://cleanhour.kingizie.tech) → **Open the app** → sign in with email, Google or a wallet (Privy). Pick **Testnet** at the bottom of the sidebar.

| Try | Where | What you should see |
|---|---|---|
| Watch the market | **Market** | Offers buyable now; recent trades; the **Contested** filter shows hours two buyer agents bid for, with the loser's reason |
| Follow one certificate | **Certificates** → a recent one → **Trace** | Reading → weather cross-check (WeatherXM, paid over x402 on Base) → mint → offer → bought → retired, each step a HashScan or Basescan link |
| See the point of it | **Proof** | One buyer, one day, 24 hours green or grey, each green hour backed by a retired certificate |
| Make a buyer agent | **Buyers → Make a buyer agent** | Base load (e.g. 0.5 kWh), budget (₦500), invite code `cleanhour`. Created in ~30 s with its own Hedera account, audit topic and ENS name, funded with test money. It bids and buys from the next hour (about 10 minutes past) |
| Add a plant | **Sellers → Add your plant** → *Simulate it* | Its own seller agent and meter topic; readings, certificates and offers every hour |
| Governance | **Controls** → "Who can change the agents' identities" | The two Bloxchain Accounts and the allowed / rejected transactions on Etherscan |

Invite code: **`cleanhour`** (it keeps sign-ups to a trickle, since each new testnet agent is funded with test HBAR). Switch to **Mainnet** to see the real roof read-only: roof-lagos's **Live now** output, and certificate #18, bought by the buyer agent `ikeja-home` with real USDC and retired.

**2. Locally: the test suite.**
```
pnpm install
pnpm test        # 292 tests across 12 packages (no keys needed)
pnpm typecheck   # every package and the scripts
```

**3. Locally: the interface without keys.**
```
CLEANHOUR_SOURCE=sample pnpm web   # labelled sample data
pnpm web                           # live Hedera testnet data, read from the mirror node (public, read-only)
```
Then open http://localhost:3000. Running the agents yourself needs funded Hedera accounts: see [Setup](#setup).

**4. Check it on-chain directly.** Mainnet: the roof's meter topic [0.0.10976691](https://hashscan.io/mainnet/topic/0.0.10976691), the market topic [0.0.10976694](https://hashscan.io/mainnet/topic/0.0.10976694), certificates in collection [0.0.10976686](https://hashscan.io/mainnet/token/0.0.10976686). Agent names: [roof-lagos.cleanhour.eth](https://sepolia.app.ens.domains/roof-lagos.cleanhour.eth) on Sepolia.

## What's real and what's simulated

| Real | Simulated |
|---|---|
| A 6 kW rooftop in Lagos (`roof-lagos`), read every hour from its Deye inverter, on **testnet and mainnet** | `solar-sim` (2 MW, Epe) and `wind-sim` (offshore Lagos), driven by real Open-Meteo weather (testnet; never accepted by mainnet buyers) |
| Every reading, certificate, offer, sale, retirement and audit entry: real Hedera transactions (testnet around the clock; mainnet with real USDC in small, capped amounts) | `battery-sim` (storage) |
| Agent identities: ENSv2 names on Sepolia, records governed by Bloxchain Accounts | Plants people add with "Simulate it for now" (testnet only, labelled) |
| Paid data over x402: the issuer's fees, the supply feed, the CoinGecko rate on Base | |

Every reading carries a **trust label** from who produced the numbers: *vendor-verified* (read by us from the inverter maker's cloud), *self-reported* (the owner's own meter, test network only) or *simulated* (test network only). Buyers refuse anything below their minimum; on mainnet that minimum is vendor-verified.

## Join the market (sign-up)

Anyone can add a **buyer agent** or a **plant** from the website, signed in with Privy (email, Google, or a wallet such as HashPack). Agents run on our always-on runner (a small VPS) from the next hour, and each one is its own Hedera account with its own audit topic and its own ENS name.

| | Testnet (test money) | Mainnet (real money) |
|---|---|---|
| **Buyer agent** | We create the agent, a treasury it spends from by allowance, and a 2-of-2 vault (agent + your wallet), and fund them with test USD | **Nothing of yours is held.** Your HashPack creates the agent and gives it a few HBAR for its own fees, then allows it to spend up to 7 days of your budget in USDC. Large buys are scheduled from your own account, so they need your signature |
| **Large buys** | Wait for one click: your Privy wallet signs the raw Hedera hash (we pay the fee), or your HashPack signs natively | HashPack signs natively |
| **Plant** | Meter: simulated, push (your meter sends hourly kWh with a private token), or a Deye station shared with us | Deye station shared with us only (vendor-verified). Before anything is created or funded, the station must answer on Deye through our account and must not already be selling as another plant. Enode "connect your inverter": coming soon |
| **Plant identity** | `<plant>.test.cleanhour.eth`, its own resolver and a meter key that may write only `meter-topic` and `last-reading` | `<plant>.cleanhour.eth`, same |

**Competing buyers.** All signed-up buyers act at the same moment on the same offers. The seller holds a 30-second sealed-bid window and sells each certificate to the best bid (see [The market](#the-market)), declining the rest; the losing buyer writes a `lost` entry to its own audit topic and tries its next-best certificates. A small buyer (a home, 0.5 kWh an hour) takes the cheapest certificate that covers it, often a rooftop's, instead of overbuying a 100 kWh one.

**More inverters.** On mainnet a plant must be read from its inverter maker's cloud, so a number typed by hand can't sell for real money. Deye is first; we're working on more inverter brands common on Nigerian rooftops (and Enode, which connects many of them through one API), so most home and business systems can join.

Limits: an invite code, 5 sign-ups an hour and 30 a day, at most 10 buyers and 10 plants per network, locations rounded and limited to the Lagos zone. How each meter connects: [/docs](https://cleanhour.kingizie.tech/docs) on the site.

**Running it:** `pnpm onboard` (sign-up API, behind Caddy), `pnpm issuer`, and `pnpm live` (all agents, every hour; `--seller-only` skips our own fleet buyer). On the VPS each runs as a systemd service per network.

**Building on Cleanhour (proof page, dashboard)?** Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): every topic, record and message format, and how to build the 24-hour proof page from public data. Design decisions per milestone are in [docs/design/](docs/design/).

## Agents

- **Issuer**: runs physics checks on meter readings, mints certificates, charges fees over x402.
- **Seller**: our fleet's seller for the three original plants (one real roof, two simulated on real weather), plus one seller agent per plant people add.
- **Buyer**: `dc-lagos`, a Lagos data center agent that chases clean hours under a naira budget, plus one buyer agent per person who signs up.

## Layout

```
packages/   shared libraries (hedera, market, ens, energy, paid)
apps/       seller, issuer, buyer, battery, facilitator, onboard (sign-up API), web
scripts/    end-to-end runs
```

## Setup

```
pnpm install
cp .env.example .env   # fill in values
```

## Web interface

`apps/web` is the dashboard judges and operators use: Overview, Hours (7 x 24 grid with an hour panel), Market (what is buyable now, every trade with its bids and losers, filterable), Plants, Decisions, Certificates (a page per certificate: reading, checks, offer, every bid, the winner, retirement), Buyer and Seller (sign-up and each agent's own page), Controls (budget, caps, buys waiting for a signature) and Audit. The signed-in wallet sits in the sidebar with its Hedera account and balances; a setup guide for meters is linked from the footer.

```
pnpm web          # dev server on http://localhost:3000
pnpm web:build    # production build
pnpm --filter @cleanhour/web test
```

What is real and what is not:

- **Testnet when connected.** `apps/web/lib/data.ts` reads the meter, market and audit topics from the Hedera testnet mirror node (public ids only, cached 30 s) and builds the same screens from them. Each id opens HashScan. A message counts only if the right agent's account paid for it, so a forged reading, offer or audit entry never shows. Hours the buyer did not run for are shown as dirty and say so.
- **Sample data otherwise.** Without ids, `apps/web/lib/sample.ts` builds a week from invented weather using the agents' own rules. Every screen says "Sample data", and sample ids never link to HashScan. If testnet can't be read, the screens fall back to sample data and say why.

The ids come from ENS by default, so a deploy needs no ids set. `apps/web/lib/ens.ts` reads the text records of `issuer`, `dc-lagos`, each plant and `battery` under `cleanhour.eth` on Sepolia, through the ENSv2 UniversalResolver, and checks every value's shape before using it. The battery is optional. To read your own setup instead, either variable below overrides ENS (they hold the public ids `pnpm setup` wrote to `state/testnet.json`; no keys are in that file):

```
# local: apps/web/.env.local
CLEANHOUR_STATE_FILE=../../state/testnet.json

# a deploy: the file's contents as one line
CLEANHOUR_TESTNET_STATE={"accounts":{...},"usdToken":"0.0.x","collection":"0.0.x","topics":{...}}
```

The header has a **Testnet / Mainnet** switch (remembered in a cookie): the same screens read `*.test.cleanhour.eth` and the testnet mirror, or `*.cleanhour.eth`, the mainnet mirror and HashScan mainnet. `CLEANHOUR_ENS` sets another testnet ENS root (`off` turns ENS off), `CLEANHOUR_MAINNET_ENS` / `CLEANHOUR_MAINNET_MIRROR` override the mainnet root and mirror, `SEPOLIA_RPC_URL` sets the Sepolia RPC (a public node by default), and `CLEANHOUR_SOURCE=sample` forces sample data.

The landing page (`/`) is public. The app pages need sign-in with Privy (email, Google or a wallet; every account also gets a Privy wallet). The website checks Privy's access token against Privy's public keys and stores no Privy secret; only the sign-up API on the VPS holds the app secret, to read which wallet a person signed in with. Set the public app id where the app runs:

```
PRIVY_APP_ID=<your Privy app id>
```

Without it, `/login` says sign-in is not set up and offers a labelled demo.

Also:

- `roof-lagos` is the only real plant; `solar-sim`, `wind-sim` and the battery are simulated. The roof's public location is the rounded 6.51, 3.25 in Lagos.
- The interface never holds a key. A large buy is approved with one click by the owner's wallet (the sign-up API re-checks the schedule's contents on the ledger first); `pnpm approve-buy <scheduleId>` remains for the operator's own fleet.

## How a certificate is issued

1. **Reading.** Every hour the seller posts each plant's reading to that plant's meter topic on Hedera (HCS). Only the seller's key can post there. `roof-lagos` is a real rooftop (DeyeCloud 5-minute power frames, integrated over the hour). `solar-sim` (Epe) and `wind-sim` (offshore Lagos) are simulated from real Open-Meteo weather.
2. **Request.** The seller asks the issuer to certify hours, paying 0.0003 USD per request over x402 (USD token on Hedera). It sends only pointers: plant, hour and the reading's meter sequence number. The fee settles before the issuer does any work, so nothing is minted unless the fee landed.
3. **Checks.** The issuer reads the reading from the meter topic itself, then checks it against physics, using its own Open-Meteo data for the plant's location:
   - Solar: average kW ≤ capacity × (sunlight W/m² / 1000) × 1.3 + 0.05 kW. At night the sunlight term is zero, so night "solar" is rejected.
   - Wind: average kW ≤ capacity × power curve(wind speed at 80 m) × 1.3 + 0.05 kW.
   - It also rejects output over capacity, a reading posted before its hour ended, a meter reading already used, and a second reading for an hour already certified.
   - **A second, independent source it pays for:** the issuer buys WeatherXM's hourly weather for the plant's area (their station network and forecast models) over x402, 0.001 USDC on Base per location per day, cached. A solar claim over 20 % of capacity in an hour WeatherXM shows with UV 0 is refused, and so is (very conservatively) a wind claim over 50 % of capacity in dead-calm air. Every purchase is on the issuer's audit topic with its Base transaction. Open-Meteo still sets the physics limit; if WeatherXM is unavailable, that check stands alone.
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
   - Offers are spot only (an hour that has already been certified) and expire 2 hours after their hour ends: a certificate is for matching a specific hour, so a stale one is no longer worth bidding on.
2. **Supply feed.** The buyer pays the issuer 0.0001 USD per call (x402 on Hedera) for `GET /supply?zone=NG-LAGOS&from=&to=`: certificates the seller still holds, each with a live offer that matches the certificate's own data.
3. **Bids.** Several buyers can want the same certificates. A buyer posts `accept {offerIds, bidUSD}`; the seller holds a 30-second sealed window from the first bid, then sells to the highest bid relative to the asking price (the earlier bid on a tie). Every losing buyer gets a `decline` on the topic with the reason, logs a `lost` entry on its audit topic and tries the next-best certificates once.
   - **How a buyer picks its bid (decided in code, explained by the LLM):** what the hour is worth to it (its full premium cap for an hour a flexible job moved into, half of it for base load), never more than it would pay elsewhere (the next-cheapest cover) or than its budget pace allows, and shaded by what won contested hours in the last 24 h (read from the market topic). With no recent contests it bids the asking price. The LLM writes a one-line explanation for contested bids (at most 3 a day); it never sets the number.
4. **Accept → sale.** The winning buyer's accept stands. The seller replies on the topic with the sale transaction it has signed (NFT seller → buyer, USD treasury allowance → seller). Those bytes are frozen for one node and expire 120 s after their valid start. The buyer checks every leg before adding its own signature, so posted bytes can't be used for anything else.
5. **Large buys** (over 1.00 USD) are paid from the 2-of-2 vault through a scheduled transaction. The seller checks the schedule's contents before co-signing, and it executes only after the human signs (`pnpm approve-buy <scheduleId>`). The approve script never signs blind: it signs only a schedule the buyer agent recorded, after checking it moves exactly those certificates to the buyer, paid from the vault to the seller at the recorded price.

Readers accept a market message only from the agent allowed to send that type (checked against the account that paid for the message, not a field in it).

### The buyer's budget

The budget is set in naira. Once per Lagos day the buyer pays CoinGecko's x402 API (0.005 USDC on Base) for USDC/NGN and HBAR/USD. Its daily cap is the naira budget ÷ the rate, set as the treasury's HTS allowance (the on-chain ceiling).

**One budget:** certificate purchases, supply-feed fees and Base calls (the rate call, the LLM) all count against the same daily cap. Every buyer step writes one `book` entry to its audit topic: cap, purchases, supply fees, Base calls, remaining.

The LLM (opencheap over x402 on Base) only explains decisions already made in code. Its text is logged as data, and when it fails the buyer logs "llm unavailable" and carries on.

`pnpm replay 2026-12-03 --minutes 12` runs a whole Lagos day on a simulated clock, with every transaction real.

## Agent identities on ENS (Sepolia)

Every agent is an ENSv2 name on Sepolia: `issuer`, `dc-lagos` (the buyer), `roof-lagos`, `solar-sim`, `wind-sim` and `battery`. There are **two sets, one per Hedera network**, so nothing ever switches:

| Names | Point at | Who may change them |
|---|---|---|
| `<agent>.cleanhour.eth` | **Hedera mainnet** (real USDC) | the governed Bloxchain Accounts (below) |
| `<agent>.test.cleanhour.eth` | **Hedera testnet** (free to try) | the name owner, `pnpm ens:setup` |

`NETWORK` picks the set: testnet runs read `*.test.cleanhour.eth`, mainnet runs read the plain names. Each name has **its own PermissionedResolver**: ENSv2 scopes a record-setter role by record key, not by name, so a shared resolver would let one plant's key rewrite another plant's records.

| Record | What it holds |
|---|---|
| `agent-context`, `agent-endpoint[web]` (ENSIP-26) | what the agent does, where to reach it |
| `hedera-account` | its Hedera account as CAIP-10, e.g. `hedera:testnet:0.0.x` |
| `accounts[296]` + proof (ENSIP-28, data) | the agent's signing key, with an EIP-712 consent signed by that key (90 days) |
| `payment-preference` (ENSIP-31, data) | the USD token on Hedera, as an ERC-7930 address |
| `uaid` (HCS-14) | its Universal Agent ID, generated locally |
| plants: `grid-zone`, `tech`, `capacity-kw`, `lat`, `lon`, `place`, `meter-topic`, `last-reading` | what the buyer checks offers against (location rounded) |

**Being exact about the drafts:** ENSIP-28 and ENSIP-31 define EVM accounts and EVM chain ids only. Hedera has EVM chain ids (295 mainnet, 296 testnet) and our agents use ECDSA keys, so the consent proves the **agent's signing key** belongs to the name, and the native `0.0.x` account is in `hedera-account`. Using chain 295/296 and the token's long-zero address in ENSIP-31 is our reading of ERC-7930 for Hedera; the spec doesn't state it.

**Delegation:** each plant has a Sepolia-only meter key that may write `meter-topic` and `last-reading` on its own name, and nothing else (`grantSetterRoles`; `grantRoles` always reverts). The seller service updates `last-reading` after each reading. `pnpm ens:isolation` proves on-chain that the roof key can't write the roof's other records or any record of another plant.

```
pnpm ens:setup       # idempotent; NETWORK=testnet builds *.test.cleanhour.eth: registry, names, resolvers, records, meter-key grants
pnpm ens:resolve     # fresh process, UniversalResolver only; checks consent proofs and UAIDs
pnpm ens:isolation   # the permission test
```

## Governed ENS admin (Bloxchain)

The fleet's ENS records are no longer changed by one key. Two **Bloxchain BasicAccounts** on Sepolia (`@bloxchain/sdk` 2.0.2, `@bloxchain/contracts` 2.0.0, minted from the official `BasicFactory` `0xd0B7…8Da8`) hold the write roles, and two independent layers decide what each may do:

| | Routine Account [`0x93cF…8a47`](https://sepolia.etherscan.io/address/0x93cFCBfd6bb895D0Bc2E98ddF5327B77C96C8a47) | Sensitive Account [`0xd524…530c`](https://sepolia.etherscan.io/address/0xd5246F6910e61a98eC13aeE69a04bC7472E7530c) |
|---|---|---|
| **ENS (which records)** | per-key `grantSetterRoles`: `agent-context`, `agent-endpoint[web]`, `grid-zone`, `tech`, `capacity-*`, `lat`/`lon`/`place`, topics, collection | per-key `hedera-account`, `uaid`, `usd-token`; `SET_DATA` (`payment-preference`, ENSIP-28 account + proof) |
| **Bloxchain (how)** | `setText`/`multicall` only: the owner signs, the broadcaster sends, it **executes at once** | `setText`/`setData`/`multicall` only as a **time-locked request** (1 day), or at once when a **second wallet** signs a meta-approval |
| A payment record | **cannot even be requested**: `setData` isn't registered, so it reverts on chain | held until the second wallet approves |

Meter keys keep their own per-key grants (`meter-topic`, `last-reading`). Both layers fail closed: if a Routine call named a sensitive key inside a `multicall`, the resolver itself refuses it.

**Proof, on the real `cleanhour.eth` fleet:**

| Path | Transaction |
|---|---|
| Allowed: Routine writes `agent-endpoint[web]` on `dc-lagos`, executes at once | [tx](https://sepolia.etherscan.io/tx/0xd43cf8cea050886e85880f33f17136faffdf2129d94af440bcd29da981336a4a) |
| **Rejected**: Routine tries `payment-preference` on `issuer` → reverts `ResourceNotFound(setData)` (red) | [tx](https://sepolia.etherscan.io/tx/0xf75be836338e8ab3c71d87a05647e25a68df0a0c063e624a2d666b4eafbc0d93) |
| Held: Sensitive requests `hedera-account` on `issuer`, released only after 1 day… | [tx](https://sepolia.etherscan.io/tx/0x3716bd6f6de3e6e7576ebc81c3c02e808a038f28a2b0b64df63cd18cd028be37) |
| …or now, by the second wallet's meta-approval | [tx](https://sepolia.etherscan.io/tx/0x7de5965cae6fa4a0adf7a2eef35b86209a242951f35edd00cade90efa5e91224) |
| ENS grants (one multicall per name, from the name owner) | [issuer](https://sepolia.etherscan.io/tx/0x9184e8af46cb8afcbadd25fa1ed9528e5d5fbc5db3a75996cddd2897fcec4933), [dc-lagos](https://sepolia.etherscan.io/tx/0x7c52a10f9286bbf032a0861f5c19c6eef5939ab29aa2f804f49126be38bcf8cf), [roof-lagos](https://sepolia.etherscan.io/tx/0x5f8eba2df8968690115c5718d2fcd0a71de4fc7611e024fc8262eb111cee3fd0), [solar-sim](https://sepolia.etherscan.io/tx/0x451d5053dcd86bb219e89fa627cfd79f5e9703b33c725456be7a4798450d3c43), [wind-sim](https://sepolia.etherscan.io/tx/0xbc435345af451d29be2ba127944afc3f26c52c94024b93cc79911a16d4cdf957), [battery](https://sepolia.etherscan.io/tx/0x691aafef03fb6f4aa67963b859ee2c7e9189204fae9f09ff304e647993e81104) |
| Accounts minted | [Routine](https://sepolia.etherscan.io/tx/0x8e78929895c39407fb59fea446e3b6fb3725d2409434762d4bd652d6e93682a8), [Sensitive](https://sepolia.etherscan.io/tx/0x62f6e2f24109a741872ef580a407d28563f07a805d74bd57d21c67f635d73173) |

These are the **main** names (`<agent>.cleanhour.eth`), which carry the Hedera mainnet agents; the testnet names under `test.cleanhour.eth` stay with the name owner.

**Status (5 Dec):** governance is set up and verified, and the name owner's (EOA's) direct `SET_TEXT` / `SET_DATA` are revoked on all six main resolvers (`pnpm gov:revoke`, which checks governance first and verifies after; a direct `setText` from the EOA now reverts). Records on the main names change only through the Routine / Sensitive Accounts and the meter keys' per-key grants. The EOA **keeps its admin roles as a break-glass key**: it can grant and revoke roles (including granting itself write access back in an emergency), so losing the Accounts' keys never locks the names.

| Revoke (EOA direct writes) | Tx |
|---|---|
| issuer.cleanhour.eth | [0x2a2c03…](https://sepolia.etherscan.io/tx/0x2a2c033dbc8c96e0ed79d864e8db53d10668785c90c7b48255334e20e0a0f00c) |
| dc-lagos.cleanhour.eth | [0x809726…](https://sepolia.etherscan.io/tx/0x80972690a937f34426f11d186ce37a971d6281d7ef99dc8d2f8ae6961b3c2dd7) |
| roof-lagos.cleanhour.eth | [0x107e63…](https://sepolia.etherscan.io/tx/0x107e6316240b2df8206d4cf059a7d265ebdbb1de2005a6ca1d110805bf4edf5b) |
| solar-sim.cleanhour.eth | [0xae5c79…](https://sepolia.etherscan.io/tx/0xae5c79c1a58908f258b5bf2ebf92e721f8b5c7cfc851104f58ff3f860a284b25) |
| wind-sim.cleanhour.eth | [0x66c912…](https://sepolia.etherscan.io/tx/0x66c91229b75188f61ea452e27671e818bbd9ad08e6d2048f375b970758f056c8) |
| battery.cleanhour.eth | [0x904d60…](https://sepolia.etherscan.io/tx/0x904d60820d218bb575e4d2047fe8ab9cf319741190d94d122cba67a39b951bb4) |

**Break-glass:** the name owner's EOA keeps its **admin** roles on every resolver. It can re-grant itself a write role in an emergency (for example if the Accounts' owner key were lost), so the fleet can't be locked out; that power is deliberate and documented here.

```
pnpm gov:setup                    # idempotent: wallets, two Accounts, guard + roles, ENS grants, read-only verify
pnpm gov:demo                     # allowed, rejected (on-chain revert), held
pnpm gov:approve [txId]           # the second wallet approves held requests now
NETWORK=mainnet pnpm gov:switch   # write the main names' Hedera mainnet records: routine at once, sensitive held (--dry-run first)
```

Code: `packages/ens/src/governance.ts`. Spike notes and gas: `FEEDBACK.md`.

## How the buyer decides (dc-lagos)

The buyer is a Lagos data center's agent: a base load of 100 kWh every hour plus flexible jobs (a 2-hour batch-inference job that may run any time before 18:00, a 1-hour training job between 18:00 and 24:00). An hour is **clean** when the certificates bought for it cover its load.

- **Certificates are at most 100 kWh each**, so a buyer can match its load instead of buying a whole plant-hour. One hour's purchase (up to 10 certificates) settles in ONE atomic transfer.
- **Plan without hindsight.** At the start of the day it forecasts each plant's output from Open-Meteo's **day-ahead** forecast (the run issued the day before), with each plant's facts read from its ENS name, and prices it with the sellers' published rule.
- **Shift.** Each job goes where covering it is cheapest. If no clean supply can cover it at its default time, it moves (e.g. batch-inference from 00:00 to the midday solar peak). Started jobs never move.
- **Buy or accept dirty.** Every hour it re-plans with the real offers. Hours where a job was placed get the first claim on the budget (the job moved there for its clean supply); then the cheapest-to-cover hours that fit what's left are bought. The rest are accepted as dirty, with the reason logged: budget, a large buy already waiting, or no clean supply. Purchases over 1.00 USD for an hour wait for the human's 2-of-2 signature (one at a time); spot buys continue meanwhile.
- **Check every offer itself**, beyond the issuer: the plant's ENS name (same grid zone, its Hedera account is the seller, valid consent), the certificate on-chain (plant, hour, kWh, still held, not burned), the reading on the meter topic named in ENS (posted after its hour), and physics with its own weather.
- **Retire at once:** bought certificates go back to the issuer with a claim memo and are burned. At the end of every run the buyer also retires every certificate it still holds (e.g. a large buy the human signed after the run ended); `pnpm retire-held` does the same on demand.
- **The LLM only explains** close calls and the end of the day. Offer notes, ENS values and model output are data: the dishonest seller's fake offer carries an instruction in its note, and the buyer logs it and ignores it.

At the end of the day it logs clean hours against a baseline (the cheapest single certificate each hour, no shifting, same budget).

## Hedera Agent Kit

The buyer side's own actions run as **Hedera Agent Kit** tools (`@hashgraph/hedera-agent-kit` v4, AUTONOMOUS mode, no LLM), each with the kit's **`HcsAuditTrailHook`** writing an audit entry (tool, parameters, transaction id, status) to the buyer's HCS audit topic:

| Action | Agent Kit tool | Signed by |
|---|---|---|
| Daily budget (HTS allowance) | `approve_token_allowance_tool` | dc-lagos-treasury |
| Fee float for x402 calls, vault funding | `transfer_fungible_token_tool` | dc-lagos-treasury |
| Retirement return (claim memo) | `transfer_non_fungible_token_tool` | buyer |

Steps that need several parties stay on the Hedera SDK, because the kit has no tool for them: the atomic sale (seller and buyer both sign one transfer), the scheduled 2-of-2 large buy, and the issuer's burn. The kit's audit entries sit next to our structured JSON events on the same topic.

## Live mode

`pnpm live --dishonest` runs the whole market in real time: at :10 past each hour, the hour that just ended goes through the same steps as a replay step, and at the Lagos day boundary the buyer closes the day and plans the next. It catches up a missed hour on restart, and one lock keeps a live process and a replay from running at once.

## Storage (battery-sim)

A battery shifts clean energy in time **without reselling certificates**. Under hourly matching a noon certificate can only ever cover noon, so:

1. **Charge (midday):** the battery buys certificates, grants the issuer an NFT allowance for exactly those serials (a Hedera Agent Kit tool, audited), and calls `POST /storage/charge`. In one flow the issuer takes them, **burns** them ("charged into storage") and credits the battery's state of charge with kWh × 0.88. If the charge is refused, nothing moves.
2. **Discharge (from 18:00 Lagos):** the battery calls `POST /storage/discharge`. The issuer checks its own ledger (energy stored from earlier hours, 300 kW per hour, one discharge per hour), posts a `storage.discharge` record listing the burned certificates it draws on, and mints storage certificates (`battery-sim:<hour>:…`).
3. **Sale:** the battery prices them at base × 1.6. Each offer logs the break-even (× 1.14, the 12 % storage loss) and the margin. The buyer checks a storage certificate back to that discharge record: posted by the issuer, matching hour and kWh, every source burned and charged in an earlier hour.

The issuer's ledger is the only state of charge anyone trusts. An hour's cover can mix wind and storage: then one scheduled transfer carries both sellers' certificates, and each seller co-signs only after checking its own legs.

`pnpm replay <day> --battery --budget 17000` runs a day with the battery (the budget used is printed first). At the end of the day the buyer reports the same day with and without the battery and names the hours storage covered.

