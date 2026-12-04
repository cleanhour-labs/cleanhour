// Public facts the interface shows. They mirror packages/hedera/src/config.ts (testnet) so the
// web app does not load the agents' server code, .env or keys. Change both together.

export type Tech = "solar" | "wind";

export interface Plant {
  name: string;
  tech: Tech;
  capacityKw: number;
  simulated: boolean;
  place: string;
  lat: number; // rounded, public
  lon: number;
  zone: string;
}

export const PLANTS: Plant[] = [
  { name: "roof-lagos", tech: "solar", capacityKw: 6, simulated: false, place: "Lagos", lat: 6.51, lon: 3.25, zone: "NG-LAGOS" },
  { name: "solar-sim", tech: "solar", capacityKw: 2000, simulated: true, place: "Epe", lat: 6.58, lon: 3.98, zone: "NG-LAGOS" },
  { name: "wind-sim", tech: "wind", capacityKw: 1500, simulated: true, place: "offshore Lagos", lat: 6.3, lon: 3.4, zone: "NG-LAGOS" },
];

export const plantByName = (name: string) => PLANTS.find((p) => p.name === name);

/** The battery: its certificates come from the issuer's state-of-charge ledger, not from a meter. */
export const STORAGE = { name: "battery-sim", ens: "battery", capacityKwh: 225, maxKw: 112.5, simulated: true, place: "Lagos", zone: "NG-LAGOS" } as const;
export const isStorage = (name: string) => name === STORAGE.name;
/** Any certificate source: a generation plant or the battery. */
export const isSource = (name: string) => !!plantByName(name) || isStorage(name);

export const RULES = {
  usdPerMWh: 3,
  scarceMultiplier: 1.25,
  approvalThresholdUSD: 1,
  dailyBudgetNGN: 11_000, // fallback only: the buyer's budget.resize audit entry wins
  supplyFeeUSD: 0.0001,
  issuanceFeeUSD: 0.0003,
};

export const EXPLORER = "https://hashscan.io/testnet";
/** The ENS app's page for one of the agents' names on Sepolia: it shows every text record. */
export const ensLink = (name: string) => `https://sepolia.app.ens.domains/${name}`;

export const hashscan = {
  tx: (id: string) => `${EXPLORER}/transaction/${id}`,
  token: (id: string, serial?: number) => `${EXPLORER}/token/${id}${serial !== undefined ? `/${serial}` : ""}`,
  topic: (id: string) => `${EXPLORER}/topic/${id}`,
  account: (id: string) => `${EXPLORER}/account/${id}`,
  schedule: (id: string) => `${EXPLORER}/schedule/${id}`,
};

export const SIMULATED_NOTE = "roof-lagos is the only real plant; solar-sim, wind-sim and the battery are simulated.";
