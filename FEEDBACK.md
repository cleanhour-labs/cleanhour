# Feedback for Bloxchain

From the Cleanhour team, after a spike and a build with `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 on Sepolia (4 Dec 2026), using the official `BasicFactory` from `official-deployed-addresses.json`.

**What we built:** two BasicAccounts that govern the ENS records of our agent fleet (six names under `cleanhour.eth`).
- **The Routine Account** writes descriptive records and executes at once.
- **The Sensitive Account** writes payment and identity records only as a time-locked request, or at once when a second wallet signs a meta-approval.

ENS per-key setter roles decide *which* records each Account may write; Bloxchain decides *how*. Code is in `packages/ens/src/governance.ts`, with transaction links in the README ("Governed ENS admin").

## What worked well

- **Allow-lists.** Calling an arbitrary external contract through the guard (register function, allow-list target per selector, grant per role) maps cleanly onto "these agents may call these resolvers".
- **Rejections are real on-chain reverts.** `TargetNotWhitelisted`, `NoPermission` and `ResourceNotFound` revert the outer transaction, so a refused action is red on Etherscan. That is exactly what a demo or an auditor needs.
- **Meta-approval by a second wallet** turns a 1-day time lock into "two signatures now or one signature after a day". That's a clear governance story for payment records.
- **Diagnostics.** `flowReadiness` / `formatFlowReadiness` named every missing piece (schema, whitelist, grants) in one call. `readInnerOutcomes` and `waitForTransactionAndAssertInner` made inner failures visible.
- **Reads for idempotent setup.** `getFunctionSchema`, `getFunctionWhitelistTargets`, `getActiveRolePermissions` and `getSupportedRoles` let our setup script check state and send only what's missing. A second run sends nothing.

## What cost us time (each one cost a failed transaction)

1. **Gas estimation starves the inner call.** `eth_estimateGas` finds the lowest gas at which the *outer* call succeeds. A caught inner revert still succeeds, so the estimate leaves the guarded work out of gas: the outer transaction is green, the record is `FAILED`, and the revert data is `0x`. We had to set both the inner `gasLimit` (60M for config batches) and an explicit outer `gas` (90M).
   - *Suggestion:* have the SDK's write helpers default the outer gas to the meta-transaction's `gasLimit` plus overhead, or warn when `options.gas` is missing on a guarded call.
2. **`CREATE_ROLE` ignores extra fields silently.** We passed function permissions inside the `CREATE_ROLE` data (role name, max wallets, permissions); the role was created without them and nothing complained. The fix was `CREATE_ROLE`, then `ADD_WALLET` and `ADD_FUNCTION_TO_ROLE`, in one batch.
   - *Suggestion:* reject trailing bytes in the decoder, or point to `encodeCreateRole` in the error.
3. **A meta-approver needs two grants.** `SIGN_META_APPROVE` is needed on the execution selector *and* on the `approveTimeLockExecutionWithMetaTx` handler (with `resolveHandlerForSelectors`). Missing the handler gives `SignerNotAuthorized` with no hint about which grant is missing.
   - *Suggestion:* a `flowReadiness` mode for the meta-approve flow.
4. **No argument-level rules.** The guard sees target and selector only. For ENS, `setText` covers both an endpoint and a payment account, so selector rules alone can't separate them. We closed the gap with ENS per-key roles and two Accounts.
   - *Suggestion:* an optional calldata predicate, even just "these bytes at this offset must equal X", which would cover "key = agent-endpoint[web]".
5. **Meta-approve skips the time lock.** This is documented ("meta-approve is not the time lock") and it's what we wanted. Still, a per-function "minimum delay even with meta-approval" would let a team choose.
6. **Gas figures on Sepolia are large.** Mint: 76.7M gas. Config batches: 6M to 22M. A guarded call: about 2.3M to 2.9M. A plain ETH transfer was 204,600 gas at the time, so these are relative numbers. A gas table in the docs would help people size `gasLimit` up front.

## Small things

- An unregistered selector reverts `ResourceNotFound(bytes32)` with the selector left-padded. Naming the function (or saying "selector not registered") would read better in an explorer.
- `official-deployed-addresses.json` with `resolveOfficialNetwork` / `getOfficialBasicMint` made using the official deployment trivial. Thank you.
