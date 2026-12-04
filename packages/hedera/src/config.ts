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
}

// Public location of the real roof is the rounded 6.51, 3.25 "Lagos" only.
const roof: PlantSpec = { tech: "solar", capacityKw: 6, simulated: false, lat: 6.51, lon: 3.25, place: "Lagos" };
const solarAt = { lat: 6.58, lon: 3.98, place: "Epe" };
const windAt = { lat: 6.3, lon: 3.4, place: "offshore Lagos" };

const NETS = {
  testnet: {
    hederaNetwork: "testnet",
    x402Network: "hedera:testnet" as `${string}:${string}`,
    mirror: "https://testnet.mirrornode.hedera.com/api/v1",
    explorer: "https://hashscan.io/testnet",
    facilitator: "https://x402.org/facilitator",
    usdToken: null as string | null, // stand-in 6-dp token, created by setup
    usdPerMWh: "3",
    approvalThresholdUSD: "1.00",
    defaultBudgetUSD: "5.00",
    vaultTopUpUSD: "10.00",
    treasurySeedUSD: "1000.00", // operator -> dc-lagos-treasury, once
    sellerSeedUSD: "5.00", // operator -> seller, for issuance fees
    issuanceFeeUSD: "0.0001", // per /issue call
    facilitatorApiKeyEnv: null as string | null,
    plants: {
      "roof-lagos": roof,
      "solar-sim": { tech: "solar", capacityKw: 2000, simulated: true, ...solarAt },
      "wind-sim": { tech: "wind", capacityKw: 1500, simulated: true, ...windAt },
    } as Record<string, PlantSpec>,
    initialHbar: { issuer: 60, seller: 10, buyer: 20, treasury: 10, vault: 2 }, // a mint costs ~0.405 HBAR
  },
  mainnet: {
    hederaNetwork: "mainnet",
    x402Network: "hedera:mainnet" as `${string}:${string}`,
    mirror: "https://mainnet-public.mirrornode.hedera.com/api/v1",
    explorer: "https://hashscan.io/mainnet",
    facilitator: "https://api.blocky402.com",
    usdToken: "0.0.456858" as string | null, // real USDC
    usdPerMWh: "3",
    approvalThresholdUSD: "1.00",
    defaultBudgetUSD: "2.00",
    vaultTopUpUSD: "2.00",
    treasurySeedUSD: "9.00",
    sellerSeedUSD: "0.50",
    issuanceFeeUSD: "0.0001", // Blocky402 documents no minimum; confirm with a real payment in M7
    facilitatorApiKeyEnv: "BLOCKY402_API_KEY" as string | null, // its docs say mainnet needs X-Api-Key
    // Scaled down: the biggest sim hour (500 kWh at 3 USD/MWh) is 1.50 USD, so one approval can't drain ~10 USDC.
    plants: {
      "roof-lagos": roof,
      "solar-sim": { tech: "solar", capacityKw: 500, simulated: true, ...solarAt },
      "wind-sim": { tech: "wind", capacityKw: 400, simulated: true, ...windAt },
    } as Record<string, PlantSpec>,
    initialHbar: { issuer: 4, seller: 2, buyer: 4, treasury: 2, vault: 1 },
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

export const issuerPort = Number(process.env.ISSUER_PORT ?? 4021);
export const issuerUrl = process.env.ISSUER_URL ?? `http://localhost:${issuerPort}`;

export const cfg = configFor(networkFrom(process.env.NETWORK));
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
