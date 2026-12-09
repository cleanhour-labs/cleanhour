// The ONLY module with network-specific values. Everything else reads `cfg`.
import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
loadEnv({ path: path.join(ROOT, ".env"), quiet: true });

export type Network = "testnet" | "mainnet";
export type Tech = "solar" | "wind";
export interface PlantSpec {
  tech: Tech;
  capacityKw: number;
  simulated: boolean;
  lat: number; // public, rounded
  lon: number;
  place: string;
  zone: string; // grid zone; the buyer only buys in its own zone
}

// Public location of the real roof is the rounded 6.51, 3.25 "Lagos" only.
export const LAGOS_ZONE = "NG-LAGOS";

/** A storage plant: certificates come only from the issuer's state-of-charge ledger (charge → burn; discharge → mint). */
export interface StorageSpec {
  tech: "storage";
  capacityKwh: number;
  maxKw: number; // charge and discharge per hour
  efficiency: number; // round trip
  premium: number; // discharge price multiple of the base price
  lat: number;
  lon: number;
  place: string;
  zone: string;
}
const batteryAt = { lat: 6.45, lon: 3.39, place: "Lagos", zone: "NG-LAGOS" };
const roof: PlantSpec = { tech: "solar", capacityKw: 6, simulated: false, lat: 6.51, lon: 3.25, place: "Lagos", zone: LAGOS_ZONE };
const solarAt = { lat: 6.58, lon: 3.98, place: "Epe", zone: LAGOS_ZONE };
const windAt = { lat: 6.3, lon: 3.4, place: "offshore Lagos", zone: LAGOS_ZONE };

/**
 * A facilitator the issuer may use. `url` is public; `urlEnv` names a .env variable holding a secret URL
 * (never logged: logs show `name` only). "own" is our facilitator service (apps/facilitator).
 */
export interface FacilitatorSpec {
  name: string;
  url?: string;
  urlEnv?: string;
}
/** SaucerSwap V2 on Hedera mainnet (ids and selectors checked on chain 4 Dec). Testnet has no USDC pool, so null there. */
export interface SaucerSwapSpec {
  router: string; // SwapRouter V2
  routerEvm: `0x${string}`;
  quoter: string; // QuoterV2 (read through the mirror node when it is not rate-limited)
  whbar: string; // WHBAR token id: the path ends in it, the router unwraps to HBAR
  poolFee: number; // USDC/WHBAR pool 0.0.3964804: 0.15 %
  api: string; // REST prices, no key
  slippage: number; // amountOutMinimum = REST spot x (1 - slippage)
  maxSwapUSD: string; // hard cap per swap
  minSwapUSD: string; // self-funding never swaps less: below this the gas eats the HBAR
  floorIssuances: number; // self-funding starts when the issuer's HBAR covers fewer issuances than this
  gasFallback: number; // gas limit when the mirror cannot estimate (Hedera bills at least 80 % of the limit)
}

export const facilitatorPort = Number(process.env.FACILITATOR_PORT ?? 4022);
const own: FacilitatorSpec = { name: "own", url: process.env.OWN_FACILITATOR_URL ?? `http://127.0.0.1:${facilitatorPort}` };

const NETS = {
  testnet: {
    hederaNetwork: "testnet",
    x402Network: "hedera:testnet" as `${string}:${string}`, // also the CAIP-2 prefix of Hedera account ids
    evmChainId: 296, // Hedera's EVM chain id (ENSIP-28 / ERC-7930)
    mirror: "https://testnet.mirrornode.hedera.com/api/v1",
    explorer: "https://hashscan.io/testnet",
    operatorEnv: "HEDERA_OPERATOR", // funder: HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY
    // Tried in order at issuer startup; the first whose /supported lists x402Network is used.
    facilitators: [{ name: "x402.org", url: "https://x402.org/facilitator" }, own] as FacilitatorSpec[],
    usdToken: null as string | null, // stand-in 6-dp token, created by setup
    usdPerMWh: "3",
    approvalThresholdUSD: "1.00",
    defaultBudgetUSD: "5.00",
    saucerswap: null as SaucerSwapSpec | null,
    vaultTopUpUSD: "10.00",
    treasurySeedUSD: "1000.00", // operator -> dc-lagos-treasury, once
    sellerSeedUSD: "5.00", // operator -> seller, for issuance fees
    issuanceFeeUSD: "0.0003", // per /issue call: early/late roof hours batch 2-3 at a time
    certChunkKwh: 100, // a plant-hour is issued as certificates of at most this many kWh
    supplyFeeUSD: "0.0001", // per /supply call, paid by the buyer
    dailyBudgetNGN: 11_000, // buyer budget; converted to the USD cap at the day's rate (M5: 10,000 → 11,000 so a job hour is scheduled AND the budget binds; checked on the 3 Dec run)
    // dc-lagos load (M5): base every hour + flexible jobs; window = Lagos hour indexes 0..23 (0 = 00:00 Lagos)
    buyerLoad: {
      baseKwh: 100,
      jobs: [
        { id: "batch-inference", kWh: 300, hours: 2, earliest: 0, deadline: 17 },
        { id: "nightly-training", kWh: 300, hours: 1, earliest: 18, deadline: 23 },
      ],
    },
    buyerFloatUSD: "1.00", // buyer-held USD for x402 fees (x402 can't spend an allowance)
    minTrust: "simulated" as "vendor" | "self" | "simulated", // the fleet's sims are fine on test money
    signupOpen: true, // anyone with the invite code may create a buyer agent (test money only)
    plantSources: ["sim", "push", "deye"] as ("sim" | "push" | "deye" | "enode")[], // meters a signed-up plant may use
    plantFunding: { hbar: 15, usd: "1.00" }, // operator -> each new plant (fees; test money)
    ownerBuyers: false, // test money: agents are funded by us (custodial, test USD); see the other network
    ownerAgent: { hbar: 10, allowanceDays: 7 },
    refillFromOperator: true, // test money: the runner tops short accounts up from the operator instead of stalling
    plants: {
      "roof-lagos": roof,
      "solar-sim": { tech: "solar", capacityKw: 2000, simulated: true, ...solarAt },
      "wind-sim": { tech: "wind", capacityKw: 1500, simulated: true, ...windAt },
    } as Record<string, PlantSpec>,
    storage: {
      "battery-sim": { tech: "storage", capacityKwh: 600, maxKw: 300, efficiency: 0.88, premium: 1.6, ...batteryAt },
    } as Record<string, StorageSpec>,
    batterySeedUSD: "5.00",
    initialHbar: { issuer: 150, seller: 20, buyer: 30, treasury: 10, vault: 2, facilitator: 10, battery: 15 }, // ~150 certs/day at ~0.4 HBAR each (<=100 kWh certificates)
  },
  mainnet: {
    hederaNetwork: "mainnet",
    x402Network: "hedera:mainnet" as `${string}:${string}`,
    evmChainId: 295,
    mirror: "https://mainnet-public.mirrornode.hedera.com/api/v1",
    explorer: "https://hashscan.io/mainnet",
    operatorEnv: "HEDERA_MAINNET_OPERATOR", // funder only: HEDERA_MAINNET_OPERATOR_ID / _KEY
    facilitators: [{ name: "launa", urlEnv: "LAUNA_FACILITATOR_URL" }, own] as FacilitatorSpec[],
    usdToken: "0.0.456858" as string | null, // real USDC
    usdPerMWh: "3",
    approvalThresholdUSD: "1.00",
    defaultBudgetUSD: "2.00",
    saucerswap: {
      router: "0.0.3949434",
      routerEvm: "0x00000000000000000000000000000000003c437a",
      quoter: "0.0.3949424",
      whbar: "0.0.1456986",
      poolFee: 1500,
      api: "https://api.saucerswap.finance",
      slippage: 0.02,
      maxSwapUSD: "0.50",
      minSwapUSD: "0.50", // = the cap: each swap pays ~2.66 HBAR fixed (gas + allowance), so only full swaps
      floorIssuances: 10,
      gasFallback: 1_050_000, // measured 4 Dec: a USDC->HBAR multicall used 897,018 gas
    } as SaucerSwapSpec | null,
    vaultTopUpUSD: "2.00",
    treasurySeedUSD: "9.00",
    sellerSeedUSD: "0.50",
    issuanceFeeUSD: "0.0003",
    batchValueMultiple: 1n as bigint | undefined, // real money: certify every hour worth at least 1 x fee, so a cloudy rooftop hour still sells on time
    certChunkKwh: 100,
    supplyFeeUSD: "0.0001",
    dailyBudgetNGN: 3_000,
    minTrust: "vendor" as "vendor" | "self" | "simulated", // real money: only meters read from the vendor's cloud
    signupOpen: false, // real money: no self-serve buyer agents (they would hold people's USDC on our server)
    plantSources: ["deye"] as ("sim" | "push" | "deye" | "enode")[], // real money: vendor-read meters only
    plantFunding: { hbar: 4, usd: "0.05" }, // ~10 days of hourly readings and issuance fees, paid by us
    ownerBuyers: true, // real money: buyer agents funded from the owner's own wallet, which keeps the USDC
    ownerAgent: { hbar: 10, allowanceDays: 7 }, // ~2.5 go on one-time setup (audit topic, USDC and certificate auto-associations at ~1 each), then ~1-2 a day. HBAR the owner sends the agent for its own fees; allowance = budget x days
    refillFromOperator: false, // real money: never moved without a person
    // Same load as testnet (not scaled): a job hour (400 kWh = 1.20 USD) must still need the 2-of-2 on mainnet,
    // and the 750 kW solar-sim's sunny hours (~435 kWh) can cover it.
    buyerLoad: {
      baseKwh: 100,
      jobs: [
        { id: "batch-inference", kWh: 300, hours: 2, earliest: 0, deadline: 17 },
        { id: "nightly-training", kWh: 300, hours: 1, earliest: 18, deadline: 23 },
      ],
    },
    buyerFloatUSD: "0.10",
    // Scaled down so the sunniest hour prices just above the 1.00 USD approval threshold
    // (3 Dec peak: 435 kWh = 1.31 USD) and even a perfect hour (600 kWh = 1.80 USD) fits the daily cap.
    plants: {
      "roof-lagos": roof,
      "solar-sim": { tech: "solar", capacityKw: 750, simulated: true, ...solarAt },
      "wind-sim": { tech: "wind", capacityKw: 400, simulated: true, ...windAt },
    } as Record<string, PlantSpec>,
    storage: {
      "battery-sim": { tech: "storage", capacityKwh: 225, maxKw: 112.5, efficiency: 0.88, premium: 1.6, ...batteryAt }, // testnet x 0.375
    } as Record<string, StorageSpec>,
    batterySeedUSD: "0.50",
    // ~90 HBAR funded: issuer covers two full days (~74 certs/day x 0.42 measured = ~31/day) + the pre-flight margin.
    initialHbar: { issuer: 66, seller: 4, buyer: 5, treasury: 3, vault: 1, facilitator: 3, battery: 3 },
  },
};

export function networkFrom(value: string | undefined): Network {
  const n = (value ?? "testnet").trim();
  if (n !== "testnet" && n !== "mainnet") throw new Error(`NETWORK must be testnet or mainnet, got "${n}"`);
  return n;
}

export function configFor(network: Network) {
  return { network, ...NETS[network] };
}

/** Shared physics/model constants (not network-specific). */
export const physics = {
  solarTolerance: 1.3,
  windTolerance: 1.3,
  noiseFloorKw: 0.05,
  simPerformanceRatio: 0.8,
  dishonestNightShare: 0.2,
  windCurve: { cutIn: 3, rated: 10, cutOut: 25 }, // m/s at 80 m
  sellerZeroBelowW: 50, // seller treats an hour averaging < 50 W as zero (nothing to certify)
  batchMaxHours: 6,
  batchValueMultiple: 3n, // send when queue value >= 3 x fee
};

/** HTS limits per transaction (mint and NFT transfers). */
export const hts = { maxMintPerTx: 10, maxNftTransfersPerTx: 10 };

/** Market rules (not network-specific). */
export const market = {
  scarceShare: 0.5, // an hour below 50 % of the plant's best hour so far that day is scarce
  scarceMultiplier: 1.25,
  offerTtlHours: 2, // a certificate only counts for its own hour: buyers decide each hour minutes after it ends, so an offer lives 2 h
  saleValidSeconds: 120, // posted sale bytes expire 120 s after their valid start
  bidWindowSeconds: 30, // a spot certificate goes to the highest bid within 30 s of its first bid
  defaultBidPremiumPct: 10, // a signed-up buyer bids up to 10 % over the asking price unless its rules say otherwise
  supplyMaxHours: 48,
};

/** Measured HBAR costs (testnet, Dec 2026) for the pre-flight check, with a safety margin applied on top. */
export const hbarCost = {
  certificate: 0.42, // issuer, measured on testnet 4 Dec: 150 certs = 62.6 HBAR (mint, delivery, audit, burn)
  topicMessage: 0.001, // seller: one reading or audit message
  settle: 0.002, // facilitator fee payer: one x402 transfer
  margin: 1.1,
};

export const issuerPort = Number(process.env.ISSUER_PORT ?? 4021);
export const issuerUrl = process.env.ISSUER_URL ?? `http://localhost:${issuerPort}`;

export const cfg = configFor(networkFrom(process.env.NETWORK));

/** Grid zone of any certificate source (generation plant or storage). */
export const isStorage = (plant: string) => !!cfg.storage[plant];
export type Config = ReturnType<typeof configFor>;

/** Name of the .env variable holding a role's private key, e.g. TESTNET_ISSUER_KEY. */
export function envKey(role: string): string {
  return `${cfg.network.toUpperCase()}_${role.toUpperCase()}_KEY`;
}

export const link = {
  tx: (txId: string) => `${cfg.explorer}/transaction/${txId}`,
  token: (id: string, serial?: number) => `${cfg.explorer}/token/${id}${serial !== undefined ? `/${serial}` : ""}`,
  topic: (id: string) => `${cfg.explorer}/topic/${id}`,
  account: (id: string) => `${cfg.explorer}/account/${id}`,
  schedule: (id: string) => `${cfg.explorer}/schedule/${id}`,
};
