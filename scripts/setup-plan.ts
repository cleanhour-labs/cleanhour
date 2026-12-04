// Dry run of `pnpm setup` for the current NETWORK: lists every account, topic, token, association and transfer
// setup would make, with its estimated cost, and checks the operator can pay. Read-only: sends nothing, writes nothing.
import { cfg, envKey, loadState } from "@cleanhour/hedera";

// Hedera fee schedule, USD per transaction (fixed in USD, paid in HBAR at the network rate).
const FEE_USD = { accountCreate: 0.05, topicCreate: 0.01, tokenCreate: 1.0, associatePerToken: 0.05, hbarTransfer: 0.0001, tokenTransfer: 0.001 };
const AGENTS = ["issuer", "seller", "buyer", "treasury", "facilitator", "battery"] as const;

type Step = { what: string; feeUSD: number; hbarOut?: number; usdOut?: number };

async function mirror<T>(path: string): Promise<T | null> {
  const r = await fetch(`${cfg.mirror}${path}`, { signal: AbortSignal.timeout(15_000) });
  return r.ok ? ((await r.json()) as T) : null;
}

const st = loadState();
const opId = process.env[`${cfg.operatorEnv}_ID`]?.trim();
if (!opId) throw new Error(`${cfg.operatorEnv}_ID is not set`);
const rate = await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>("/network/exchangerate");
if (!rate) throw new Error("mirror: no exchange rate");
const hbarUSD = rate.current_rate.cent_equivalent / rate.current_rate.hbar_equivalent / 100;
const usd = cfg.usdToken ?? st.usdToken ?? "(stand-in token, created below)";

const steps: Step[] = [];
const keysToMake = [...AGENTS, "human"].filter((r) => !process.env[envKey(r)]).map(envKey);

for (const role of AGENTS) if (!st.accounts[role]) steps.push({ what: `create account ${role}, ${cfg.initialHbar[role]} HBAR`, feeUSD: FEE_USD.accountCreate, hbarOut: cfg.initialHbar[role] });
if (!st.accounts.vault) steps.push({ what: `create vault account (2-of-2 buyer + human), ${cfg.initialHbar.vault} HBAR`, feeUSD: FEE_USD.accountCreate, hbarOut: cfg.initialHbar.vault });
if (!cfg.usdToken && !st.usdToken) steps.push({ what: "create stand-in USD token", feeUSD: FEE_USD.tokenCreate });
if (!st.collection) steps.push({ what: 'create certificate collection "Cleanhour Hourly Certificate" (NFT, supply key = issuer, no admin key)', feeUSD: FEE_USD.tokenCreate });

const assoc: [string, number][] = [
  ["issuer", 1],
  ["seller", 2],
  ["buyer", 2],
  ["treasury", 1],
  ["battery", 2],
  ["vault", 1],
];
for (const [role, n] of assoc) {
  const id = st.accounts[role as keyof typeof st.accounts];
  const have = id ? (st.associated[id]?.length ?? 0) : 0;
  if (have < n) steps.push({ what: `associate ${role} with ${n === 2 ? "collection + USDC" : "USDC"}`, feeUSD: FEE_USD.associatePerToken * (n - have) });
}
for (const owner of ["issuer", "seller", "buyer", "battery"] as const) if (!st.topics.audit[owner]) steps.push({ what: `create audit topic ${owner}`, feeUSD: FEE_USD.topicCreate });
for (const plant of Object.keys(cfg.plants)) if (!st.topics.meter[plant]) steps.push({ what: `create meter topic ${plant} (${cfg.plants[plant].capacityKw} kW)`, feeUSD: FEE_USD.topicCreate });
if (!st.topics.market) steps.push({ what: "create market topic (1-of-3: seller, buyer, battery)", feeUSD: FEE_USD.topicCreate });
if (!st.treasurySeedTx) steps.push({ what: `seed dc-lagos-treasury with ${cfg.treasurySeedUSD} USDC`, feeUSD: FEE_USD.tokenTransfer, usdOut: Number(cfg.treasurySeedUSD) });
if (!st.sellerSeedTx) steps.push({ what: `seed seller with ${cfg.sellerSeedUSD} USDC (issuance fees)`, feeUSD: FEE_USD.tokenTransfer, usdOut: Number(cfg.sellerSeedUSD) });
if (!st.batterySeedTx) steps.push({ what: `seed battery with ${cfg.batterySeedUSD} USDC`, feeUSD: FEE_USD.tokenTransfer, usdOut: Number(cfg.batterySeedUSD) });

const acct = await mirror<{ balance: { balance: number; tokens: { token_id: string; balance: number }[] } }>(`/accounts/${opId}`);
const opHbar = (acct?.balance.balance ?? 0) / 1e8;
const opUsdc = cfg.usdToken ? (acct?.balance.tokens.find((t) => t.token_id === cfg.usdToken)?.balance ?? 0) / 1e6 : NaN;

const fmt = (x: number, dp = 2) => x.toFixed(dp);
console.log(`DRY RUN: network ${cfg.network}, operator ${opId}, HBAR = ${fmt(hbarUSD, 5)} USD, USD token ${usd}. Nothing is sent.\n`);
console.log(keysToMake.length ? `would generate ${keysToMake.length} new keys into .env: ${keysToMake.join(", ")}\n` : "all agent keys already in .env\n");
let fees = 0;
let hbarOut = 0;
let usdOut = 0;
for (const [i, s] of steps.entries()) {
  const feeH = s.feeUSD / hbarUSD;
  fees += feeH;
  hbarOut += s.hbarOut ?? 0;
  usdOut += s.usdOut ?? 0;
  const moves = [s.hbarOut ? `${s.hbarOut} HBAR` : "", s.usdOut ? `${fmt(s.usdOut)} USDC` : ""].filter(Boolean).join(" + ");
  console.log(`${String(i + 1).padStart(2)}. ${s.what.padEnd(86)} fee ~${fmt(feeH, 3)} HBAR ($${fmt(s.feeUSD, 4)})${moves ? `  moves ${moves}` : ""}`);
}
const hbarNeed = fees + hbarOut;
console.log(`\npre-flight totals`);
console.log(`  fees:            ~${fmt(fees)} HBAR ($${fmt(fees * hbarUSD)})`);
console.log(`  HBAR to agents:   ${fmt(hbarOut)} HBAR`);
console.log(`  HBAR needed:     ~${fmt(hbarNeed)} HBAR   operator has ${fmt(opHbar)} HBAR  -> ${opHbar >= hbarNeed ? `OK, ${fmt(opHbar - hbarNeed)} left` : `SHORT by ${fmt(hbarNeed - opHbar)} HBAR`}`);
if (cfg.usdToken) console.log(`  USDC needed:      ${fmt(usdOut)} USDC   operator has ${fmt(opUsdc)} USDC  -> ${opUsdc >= usdOut ? `OK, ${fmt(opUsdc - usdOut)} left` : `SHORT by ${fmt(usdOut - opUsdc)} USDC`}`);
console.log(`\nfees are the published Hedera USD schedule at today's rate; real charges vary slightly with signatures and memo size.`);
