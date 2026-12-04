// Idempotent bootstrap. Creates only what is missing from state/<network>.json.
// A key is written to .env BEFORE the account that uses it is created.
import {
  AccountCreateTransaction,
  Hbar,
  KeyList,
  PrivateKey,
  TokenAssociateTransaction,
  TokenCreateTransaction,
  TokenSupplyType,
  TokenType,
  TopicCreateTransaction,
  TransferTransaction,
  type Key,
} from "@hiero-ledger/sdk";
import { cfg, envKey, link } from "./config.ts";
import { keyFor, operator, party, usdToken, collection } from "./client.ts";
import { loadState, persistEnv, saveState, type AgentRole, type State } from "./state.ts";
import { toUnits } from "./money.ts";
import { get } from "./mirror.ts";

type Log = (msg: string) => void;
const AGENTS: AgentRole[] = ["issuer", "seller", "buyer", "treasury", "facilitator", "battery"];

function ensureKey(role: AgentRole | "human") {
  if (!process.env[envKey(role)]) persistEnv(envKey(role), PrivateKey.generateECDSA().toStringDer());
}

async function createAccount(key: Key, hbar: number, memo: string): Promise<{ id: string; tx: string }> {
  const op = operator();
  const resp = await new AccountCreateTransaction()
    .setKeyWithoutAlias(key)
    .setInitialBalance(new Hbar(hbar))
    .setAccountMemo(memo)
    .execute(op.client);
  const r = await resp.getReceipt(op.client);
  return { id: r.accountId!.toString(), tx: resp.transactionId.toString() };
}

async function createTopic(memo: string, submitKey: Key): Promise<{ id: string; tx: string }> {
  const op = operator();
  const resp = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(submitKey).execute(op.client);
  const r = await resp.getReceipt(op.client);
  return { id: r.topicId!.toString(), tx: resp.transactionId.toString() };
}

/** Meter topic for a plant (submit key = seller). Idempotent. */
export async function createPlant(plantId: string, log: Log = console.log): Promise<string> {
  if (!cfg.plants[plantId]) throw new Error(`unknown plant "${plantId}"`);
  const st = loadState();
  if (st.topics.meter[plantId]) return st.topics.meter[plantId];
  const t = await createTopic(`cleanhour meter ${plantId}`, keyFor("seller").publicKey);
  st.topics.meter[plantId] = t.id;
  saveState(st);
  log(`meter topic ${plantId}: ${t.id} ${link.topic(t.id)}`);
  return t.id;
}

async function associate(st: State, account: string, tokens: string[], signers: PrivateKey[], log: Log) {
  const have = st.associated[account] ?? [];
  const missing = tokens.filter((t) => !have.includes(t));
  if (!missing.length) return;
  const op = operator();
  let tx = new TokenAssociateTransaction().setAccountId(account).setTokenIds(missing).freezeWith(op.client);
  for (const k of signers) tx = await tx.sign(k);
  const resp = await tx.execute(op.client);
  await resp.getReceipt(op.client);
  st.associated[account] = [...have, ...missing];
  saveState(st);
  log(`associated ${account} with ${missing.join(", ")} ${link.tx(resp.transactionId.toString())}`);
}

export async function setup(log: Log = console.log): Promise<State> {
  const op = operator();
  log(`network ${cfg.network}, operator ${op.id} (funder only)`);
  for (const r of [...AGENTS, "human" as const]) ensureKey(r);

  let st = loadState();
  for (const role of AGENTS) {
    if (st.accounts[role]) continue;
    const a = await createAccount(keyFor(role).publicKey, cfg.initialHbar[role], `cleanhour ${role}`);
    st.accounts[role] = a.id;
    saveState(st);
    log(`account ${role}: ${a.id} ${link.tx(a.tx)}`);
  }
  if (!st.accounts.vault) {
    const vaultKey = new KeyList([keyFor("buyer").publicKey, keyFor("human").publicKey], 2);
    const a = await createAccount(vaultKey, cfg.initialHbar.vault, "cleanhour dc-lagos vault (2-of-2)");
    st.accounts.vault = a.id;
    saveState(st);
    log(`account vault (2-of-2 agent+human): ${a.id} ${link.tx(a.tx)}`);
  }

  if (!cfg.usdToken && !st.usdToken) {
    const resp = await new TokenCreateTransaction()
      .setTokenName("Cleanhour Test Dollar")
      .setTokenSymbol("tUSD")
      .setTokenMemo("Testnet stand-in for USDC, no value")
      .setTokenType(TokenType.FungibleCommon)
      .setDecimals(6)
      .setInitialSupply(toUnits("1000000"))
      .setTreasuryAccountId(op.id)
      .setSupplyKey(op.key.publicKey)
      .execute(op.client);
    st.usdToken = (await resp.getReceipt(op.client)).tokenId!.toString();
    saveState(st);
    log(`stand-in USD: ${st.usdToken} ${link.tx(resp.transactionId.toString())}`);
  }
  const usd = usdToken();

  if (!st.collection) {
    const issuer = party("issuer");
    const tx = await new TokenCreateTransaction()
      .setTokenName("Cleanhour Hourly Certificate")
      .setTokenSymbol("CHC")
      .setTokenMemo("Demo attestation, not an accredited registry certificate")
      .setTokenType(TokenType.NonFungibleUnique)
      .setSupplyType(TokenSupplyType.Infinite)
      .setDecimals(0)
      .setInitialSupply(0)
      .setTreasuryAccountId(issuer.id)
      .setSupplyKey(issuer.key.publicKey) // no admin, wipe, freeze, KYC or pause key
      .freezeWith(op.client)
      .sign(issuer.key);
    const resp = await tx.execute(op.client);
    st.collection = (await resp.getReceipt(op.client)).tokenId!.toString();
    saveState(st);
    log(`certificate collection: ${st.collection} ${link.tx(resp.transactionId.toString())}`);
  }
  const col = collection();

  const a = st.accounts as Record<string, string>;
  await associate(st, a.issuer, [usd], [keyFor("issuer")], log);
  await associate(st, a.seller, [col, usd], [keyFor("seller")], log);
  await associate(st, a.buyer, [col, usd], [keyFor("buyer")], log); // usd: the float for x402 fees
  await associate(st, a.treasury, [usd], [keyFor("treasury")], log);
  await associate(st, a.battery, [col, usd], [keyFor("battery")], log); // buys charge certs, sells storage certs
  await associate(st, a.vault, [usd], [keyFor("buyer"), keyFor("human")], log);

  const auditKeys = {
    issuer: keyFor("issuer").publicKey,
    seller: keyFor("seller").publicKey,
    buyer: new KeyList([keyFor("buyer").publicKey, keyFor("treasury").publicKey], 1),
    battery: keyFor("battery").publicKey,
  };
  for (const owner of ["issuer", "seller", "buyer", "battery"] as const) {
    if (st.topics.audit[owner]) continue;
    const t = await createTopic(`cleanhour audit ${owner}`, auditKeys[owner]);
    st.topics.audit[owner] = t.id;
    saveState(st);
    log(`audit topic ${owner}: ${t.id} ${link.topic(t.id)}`);
  }
  for (const plantId of Object.keys(cfg.plants)) await createPlant(plantId, log);
  st = loadState(); // createPlant saved the meter topics; don't overwrite them with this older copy
  if (!st.topics.market) {
    // Offers, accepts and sale bytes. Either agent may post; readers check who paid for each message.
    // Any of our market agents may post (seller and battery sell; buyer and battery buy). 1-of-3.
    const t = await createTopic("cleanhour market", new KeyList([keyFor("seller").publicKey, keyFor("buyer").publicKey, keyFor("battery").publicKey], 1));
    st.topics.market = t.id;
    saveState(st);
    log(`market topic: ${t.id} ${link.topic(t.id)}`);
  }

  // Keep agents able to pay fees: top up from the operator (the funder) when below half of the starting HBAR.
  for (const role of [...AGENTS, "vault" as const]) {
    const id = st.accounts[role]!;
    const r = await get<{ balance: { balance: number } }>(`/accounts/${id}`);
    if (!r) continue;
    const target = cfg.initialHbar[role];
    if (r.balance.balance / 1e8 >= target / 2) continue;
    const resp = await new TransferTransaction()
      .addHbarTransfer(op.id, new Hbar(-target))
      .addHbarTransfer(id, new Hbar(target))
      .setTransactionMemo(`top up ${role} fees`)
      .execute(op.client);
    await resp.getReceipt(op.client);
    log(`topped up ${role} with ${target} HBAR ${link.tx(resp.transactionId.toString())}`);
  }

  st = loadState();
  if (!st.treasurySeedTx) {
    const amount = toUnits(cfg.treasurySeedUSD);
    const resp = await new TransferTransaction()
      .addTokenTransfer(usd, op.id, -amount)
      .addTokenTransfer(usd, a.treasury, amount)
      .setTransactionMemo("seed dc-lagos-treasury")
      .execute(op.client);
    await resp.getReceipt(op.client);
    st.treasurySeedTx = resp.transactionId.toString();
    saveState(st);
    log(`seeded dc-lagos-treasury with ${cfg.treasurySeedUSD} USD ${link.tx(st.treasurySeedTx)}`);
  }
  st = loadState();
  if (!st.sellerSeedTx) {
    const amount = toUnits(cfg.sellerSeedUSD);
    const resp = await new TransferTransaction()
      .addTokenTransfer(usd, op.id, -amount)
      .addTokenTransfer(usd, a.seller, amount)
      .setTransactionMemo("seed seller for issuance fees")
      .execute(op.client);
    await resp.getReceipt(op.client);
    st.sellerSeedTx = resp.transactionId.toString();
    saveState(st);
    log(`seeded seller with ${cfg.sellerSeedUSD} USD for fees ${link.tx(st.sellerSeedTx)}`);
  }
  st = loadState();
  if (!st.batterySeedTx) {
    const amount = toUnits(cfg.batterySeedUSD);
    const resp = await new TransferTransaction()
      .addTokenTransfer(usd, op.id, -amount)
      .addTokenTransfer(usd, a.battery, amount)
      .setTransactionMemo("seed battery for charge purchases and fees")
      .execute(op.client);
    await resp.getReceipt(op.client);
    st.batterySeedTx = resp.transactionId.toString();
    saveState(st);
    log(`seeded battery with ${cfg.batterySeedUSD} USD ${link.tx(st.batterySeedTx)}`);
  }
  return st;
}
