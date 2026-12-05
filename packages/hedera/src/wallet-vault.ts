// Make a wallet (HashPack) the human approver: a NEW 2-of-2 vault (buyer agent key + the wallet's key), funded,
// then the old vault's USD moves across. No wallet signature is needed for this (an account create needs only the
// payer), and from now on every large buy needs that wallet's signature on the schedule. Idempotent per wallet.
import { AccountCreateTransaction, AccountId, Hbar, KeyList, PublicKey, TokenId, TransferTransaction } from "@hiero-ledger/sdk";
import { cfg, link } from "./config.ts";
import { keyFor, operator, party, usdToken } from "./client.ts";
import { loadState, saveState } from "./state.ts";
import { get, tokenBalance, waitFor } from "./mirror.ts";
import { audit } from "./audit.ts";
import { auditTopic } from "./sale.ts";

type Log = (s: string) => void;
const ACCOUNT = /^0\.0\.\d{1,12}$/;

/** The wallet account's public key, from the mirror node. Only single keys (ED25519 or ECDSA) are accepted. */
export async function walletPublicKey(account: string): Promise<PublicKey> {
  if (!ACCOUNT.test(account)) throw new Error(`bad account id ${account}`);
  const a = await get<{ key?: { _type?: string; key?: string } }>(`/accounts/${account}`);
  const k = a?.key;
  if (!k?.key || !/^[0-9a-f]{64,66}$/i.test(k.key)) throw new Error(`${account}: no single public key on the mirror node (key lists are not supported)`);
  if (k._type === "ECDSA_SECP256K1") return PublicKey.fromStringECDSA(k.key);
  if (k._type === "ED25519") return PublicKey.fromStringED25519(k.key);
  throw new Error(`${account}: unsupported key type ${k._type}`);
}

export async function moveVaultToWallet(wallet: string, log: Log = console.log, opts: { dryRun?: boolean } = {}) {
  const st = loadState();
  const old = st.accounts.vault;
  if (!old) throw new Error("no vault in state (run setup first)");
  const walletKey = await walletPublicKey(wallet);
  if (st.approver === wallet) {
    log(`vault ${old} already needs ${wallet}'s signature: nothing to do`);
    return { vault: old, created: false };
  }
  const usd = usdToken();
  const balance = await tokenBalance(old, usd);
  log(`old vault ${old} (agent + .env human key), USD ${balance} units; new approver ${wallet} (${walletKey.toStringRaw().slice(0, 10)}...)`);
  if (opts.dryRun) {
    log("dry run: would create a 2-of-2 vault (buyer agent + wallet), move the USD across and record the approver");
    return { vault: old, created: false };
  }
  const buyer = party("buyer");
  const op = operator();
  const resp = await new AccountCreateTransaction()
    .setKeyWithoutAlias(new KeyList([buyer.key.publicKey, walletKey], 2))
    .setInitialBalance(new Hbar(cfg.initialHbar.vault))
    .setMaxAutomaticTokenAssociations(5) // receives the USD token without the wallet signing an association
    .setAccountMemo(`cleanhour dc-lagos vault (2-of-2 agent + wallet ${wallet})`)
    .execute(op.client);
  const vault = (await resp.getReceipt(op.client)).accountId!.toString();
  log(`  new vault ${vault} ${link.tx(resp.transactionId.toString())}`);
  // Record it straight away: a crash after this point must not create a second vault.
  st.previousVaults = [...(st.previousVaults ?? []), old];
  st.accounts.vault = vault;
  st.approver = wallet;
  saveState(st);
  let moveTx: string | undefined;
  if (balance > 0n) {
    const tx = await new TransferTransaction()
      .addTokenTransfer(TokenId.fromString(usd), AccountId.fromString(old), -balance)
      .addTokenTransfer(TokenId.fromString(usd), AccountId.fromString(vault), balance)
      .freezeWith(buyer.client)
      .sign(keyFor("human"));
    const r = await tx.execute(buyer.client); // the buyer client adds the agent's signature: 2 of 2 on the old vault
    await r.getReceipt(buyer.client);
    moveTx = r.transactionId.toString();
    log(`  moved ${balance} USD units ${old} -> ${vault} ${link.tx(moveTx)}`);
    await waitFor(() => tokenBalance(vault, usd), (b) => b >= balance);
  }
  await audit(auditTopic("buyer"), buyer, "buyer", "vault.approver", `vault:${vault}`, { vault, approver: wallet, previous: old, createTx: resp.transactionId.toString(), moveTx: moveTx ?? null });
  return { vault, created: true };
}
