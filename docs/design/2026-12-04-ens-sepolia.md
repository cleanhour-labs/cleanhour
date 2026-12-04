# Design: ENS agent identities on Sepolia (M4)

- **Tier:** 3 (contract deployments, role grants, signed consent). **Prototype mode**: capacity/scaling skipped; idempotency, timeouts, secrets, access control and the isolation test kept.
- **Goal:** every agent is an ENSv2 name on Sepolia that anyone can resolve: who it is, where to reach it, which Hedera account it uses (with that account key's signed consent), how it wants to be paid, its HCS-14 agent ID, and for plants the physical facts the buyer checks. Each plant's meter key can update only `meter-topic` and `last-reading` on its own name.
- **Done when** every agent resolves from a fresh script, and an on-chain test shows a plant's meter key can't write another record or another plant's record.
- **Builds on:** the pre-build ENS tool check (addresses, role bits, gas, gotchas), design doc change 1 (one PermissionedResolver per plant, `grantSetterRoles`), specs read 4 Dec: ENSIP-26, ENSIP-28, ENSIP-31 (drafts), HCS-14 (draft).

## 1. Components

| Component | Interface | Owns |
|---|---|---|
| `packages/ens` (new, viem, Sepolia only) | `dnsEncode`, `namehash`; `ensureName`, `ensureSubname`, `ensureResolver`, `setRecords(name, records)` (one `multicall` per resolver, only changed values), `grantMeter(name, key)`; `resolveAgent(name) → AgentRecord` (UniversalResolver); `consentSignature`, `erc7930`, `uaid` (pure) | `state/ens-sepolia.json`: name, UserRegistry, resolver per subname, tx hashes |
| `scripts/ens-setup.ts` | `pnpm ens:setup`: register name → subnames → resolvers → records → grants. Idempotent: reads chain state first, writes only what differs | — |
| `scripts/ens-resolve.ts` | `pnpm ens:resolve [name]`: fresh process, UniversalResolver only, prints typed records | — |
| `scripts/ens-isolation.ts` | the on-chain isolation test (§6) | — |
| `apps/seller` | after posting a reading: `last-reading` update with that plant's meter key (async, never blocks issuance) | — |

```
owner key (SEPOLIA_PRIVATE_KEY) ── registers cleanhour.eth (+ own UserRegistry as subregistry)
   ├─ issuer.cleanhour.eth      ─ PermissionedResolver #1
   ├─ dc-lagos.cleanhour.eth    ─ PermissionedResolver #2   (buyer agent)
   ├─ roof-lagos.cleanhour.eth  ─ PermissionedResolver #3 ── meter key R: setter(meter-topic, last-reading)
   ├─ solar-sim.cleanhour.eth   ─ PermissionedResolver #4 ── meter key S: same, this resolver only
   └─ wind-sim.cleanhour.eth    ─ PermissionedResolver #5 ── meter key W: same, this resolver only
buyer (M5) ── UniversalResolver ──▶ records ──▶ checks offers against them
```

## 2. Decisions to confirm

1. **Name:** `cleanhour.eth` on Sepolia ENSv2 (fallback `cleanhour-market.eth` if taken), 1 year, MockUSDC (free mint). Subnames: `issuer`, `dc-lagos`, `roof-lagos`, `solar-sim`, `wind-sim`.
2. **One meter key per plant, Sepolia only:** `<NET>_METER_<PLANT>_KEY` (secp256k1, generated into `.env` like the agent keys), each funded with 0.003 Sepolia ETH by the owner. The seller service holds all three, but each key is granted on **its own plant's resolver only**, so the isolation test is real. (One shared seller key on all three resolvers would make "can't write another plant" untestable.)
3. **Records (text unless marked data):**

| Key | Who | Value |
|---|---|---|
| `agent-context` (ENSIP-26) | all | short JSON: role, what it does, how to verify, "certificates are demo attestations, not registry certificates" |
| `agent-endpoint[web]` (ENSIP-26) | all | dashboard URL (set in M6; until then the repo URL once public, else empty) |
| `hedera-account` | all | CAIP-10 `hedera:testnet:0.0.x` / `hedera:mainnet:0.0.x` (from the current `NETWORK`) |
| `accounts[296]` / `accounts[295]` + proof `accounts[296][0x…]` (**data**, ENSIP-28) | all | the agent's **Hedera ECDSA key's EVM address**, with an EIP-712 consent signed by that same key, expiry 90 days |
| `payment-preference` (**data**, ENSIP-31) | issuer, plants | one ERC-7930 entry: the USD token on Hedera's EVM chain id (296 testnet / 295 mainnet), token = its long-zero EVM address (mainnet USDC 0.0.456858 = `0x…06f89a`) |
| `uaid` (HCS-14) | all | `uaid:aid:<base58(sha384(canonical JSON))>;uid=0;registry=cleanhour;proto=rest;nativeId=hedera:<net>:0.0.x` |
| `grid-zone`, `tech`, `capacity-kw`, `lat`, `lon`, `place` | plants | from config (rounded public location; roof = 6.51, 3.25, "Lagos") |
| `meter-topic` | plants (meter key may write) | HCS topic id |
| `last-reading` | plants (meter key may write) | `{"hour":"…","kWh":"…","seq":n}` |
| `market-topic`, `audit-topic` | issuer / dc-lagos | HCS topic ids |

4. **Honesty about the specs (drafts):** ENSIP-28 and ENSIP-31 define EVM accounts and EVM chain ids only. Hedera has EVM chain ids (295/296) and our agent keys are ECDSA, so the proof binds the **agent's signing key** to the name, and the native `0.0.x` account sits in `hedera-account`. The README says exactly that. ENSIP-31 via chain 295 + the token's long-zero address is our reading of ERC-7930 for Hedera, not something the spec states.
5. **HCS-14 UAID generated locally** (normative steps: trim, lowercase registry/protocol, sort skills, keys sorted, SHA-384, base58). No SDK dependency; a unit test pins the algorithm. `registry=cleanhour`, `protocol=rest`, skills `[17]` (API integration).
6. **Records follow `NETWORK`.** Built on testnet IDs now; at M7, `NETWORK=mainnet pnpm ens:setup` rewrites `hedera-account`, proofs, UAIDs and `payment-preference` to mainnet values (only changed records are written).
7. **`last-reading` updates:** live mode, once per plant per hour. Replay: once per plant per step, sent in parallel (3 keys, 3 senders), never blocking issuance; a failure is logged and retried next step.
8. **Mainnet ENS** stays out of scope (v2 not open for registrations); recheck before submission.

## 3. Idempotency, failure, limits

| Step | Guard | Runs twice / fails |
|---|---|---|
| register | `isAvailable` + owner check; commitment secret derived from name + owner (deterministic) | Already ours → skip. Commit done but register failed → reuse commitment after 60 s |
| subname | UserRegistry owner-of check | Exists → skip |
| resolver | state file + `getResolver` on chain | Set → skip; deployed but not set → `setResolver` only |
| records | read current values, write only differences, one `multicall` per resolver | Re-run writes nothing |
| grants | `hasRoles` check first | Re-run grants nothing |
| ETH | owner balance ≥ estimated gas × 1.5 checked before starting | Refuse with the shortfall |

Timeouts: RPC 20 s, 2 retries; receipt wait 120 s. Gas estimate before every write; Sepolia gas price cap 50 gwei.

## 4. Cost (Sepolia)

Per subname ≈ 1.44M (register 603k + resolver 791k + setResolver 50k) + records multicall ≈ 0.6M; plants + 2 grants ≈ 0.52M. Name + UserRegistry ≈ 2.2M. **Total ≈ 14M gas** ≈ 0.01–0.02 ETH at today's prices, plus 3 × 0.003 ETH for meter keys. Wallet holds 0.096 Sepolia ETH.

## 5. Security

- Owner key (`SEPOLIA_PRIVATE_KEY`) keeps admin on every resolver; meter keys get `SET_TEXT` only, for two keys, on one resolver each. `grantRoles` is never used (always reverts).
- Consent signatures are created locally from the agent keys in `.env`; keys are never printed.
- Public records contain no exact roof location, station id, address or owner name.
- Values read back by the buyer (M5) are data: parsed and compared, never executed.

## 6. Tests

| Rule | Test |
|---|---|
| DNS encoding | `roof-lagos.cleanhour.eth` encodes to the known bytes |
| ENSIP-28 consent | sign with an agent key → `recoverTypedDataAddress` = that key's address; wrong node/chain/expiry → different signer |
| ERC-7930 | mainnet USDC entry encodes to the expected bytes; decodes back |
| HCS-14 | same fields in any order/case → same UAID; a changed skill → different UAID |
| Record diff | equal values → no write; one changed → one setText in the multicall |
| **Isolation (on-chain)** | roof meter key: sets `meter-topic` on roof ✔; sets `capacity-kw` on roof ✖ `EACUnauthorizedAccountRoles`; sets `meter-topic` on solar-sim ✖; via the solar-sim resolver with roof's name ✖ |
| **Fresh resolve** | `pnpm ens:resolve` in a new process resolves all five names via the UniversalResolver, consent proofs verify, UAIDs recompute |

> **Status:** approved by the team before any code was written; the changes made at review and during the build are listed below.
