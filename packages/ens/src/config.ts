// ENSv2 on Sepolia (ENS stays on Sepolia: v2 is not open for mainnet registrations). Addresses from
// docs.ens.domains/learn/deployments, verified in the 3 Dec tool check (docs/RESULTS.md check 6).
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, type Chain, type Hex, type PrivateKeyAccount, type PublicClient, type Transport, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ROOT, cfg } from "@cleanhour/hedera";
import ETHRegistrar from "./abi/ETHRegistrar.json" with { type: "json" };
import ETHRegistry from "./abi/ETHRegistry.json" with { type: "json" };
import MockUSDC from "./abi/MockUSDC.json" with { type: "json" };
import Resolver from "./abi/PermissionedResolverImpl.json" with { type: "json" };
import UserRegistry from "./abi/UserRegistryImpl.json" with { type: "json" };
import Factory from "./abi/VerifiableFactory.json" with { type: "json" };

export const ENS = {
  chainId: sepolia.id,
  registrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  factory: "0xda70306c98e97ece36f997a21368e53298572991",
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  userRegistryImpl: "0x9bd8a88719068d09ecee662f36c0e3856708366a",
  mockUsdc: "0x240b0316df57887dbbe58b586508b19e633a14aa",
  universal: "0x24e1d8e068620b647ca097f961a61055f4f42d72", // UniversalResolverV2 on the documented root. The 0xeEeE proxy was repointed to another root on ~8 Dec and no longer finds our names
  explorer: "https://sepolia.etherscan.io",
} as const satisfies Record<string, string | number>;

export const ABI = { ETHRegistrar, ETHRegistry, MockUSDC, Resolver, UserRegistry, Factory } as const;

/** Name choice: the first free one is registered once and kept in state. */
export const NAME_CANDIDATES = ["cleanhour", "cleanhour-market"];
export const SUBNAMES = ["issuer", "dc-lagos", "roof-lagos", "solar-sim", "wind-sim", "battery"] as const;
export type Subname = (typeof SUBNAMES)[number];
/** Plant id → ENS subname (the storage plant `battery-sim` is the agent `battery`). */
export const ensSubname = (plant: string) => (plant === "battery-sim" ? "battery" : plant);

// Registry roles (RESULTS.md check 6) and resolver roles (PermissionedResolverLib).
export const REG = { REGISTRAR: 1n, SET_PARENT: 1n << 8n, UNREGISTER: 1n << 12n, RENEW: 1n << 16n, SET_SUBREGISTRY: 1n << 20n, SET_RESOLVER: 1n << 24n, UPGRADE: 1n << 124n };
export const RES = { SET_ADDRESS: 1n, SET_TEXT: 1n << 4n, SET_DATA: 1n << 24n, UPGRADE: 1n << 124n };
export const admin = (r: bigint) => r << 128n;
export const allOf = (roles: Record<string, bigint>) => Object.values(roles).reduce((a, r) => a | r | admin(r), 0n);

export const METER_KEYS_FIELDS = ["meter-topic", "last-reading"] as const; // the only records a meter key may write
export const meterFundETH = "0.01"; // per meter key (a replayed day = 24 last-reading writes per plant)
export const lastReadingGas = 150_000n;

export const RPC_TIMEOUT_MS = 20_000;
const transport = () => http(process.env.SEPOLIA_RPC_URL?.trim() || undefined, { timeout: RPC_TIMEOUT_MS, retryCount: 2 });
export const publicClient = (): PublicClient<Transport, Chain> => createPublicClient({ chain: sepolia, transport: transport() }) as PublicClient<Transport, Chain>;
export const walletFor = (account: PrivateKeyAccount): WalletClient<Transport, Chain, PrivateKeyAccount> => createWalletClient({ chain: sepolia, transport: transport(), account });

export function hexKey(raw: string): Hex {
  const k = raw.trim();
  return (k.startsWith("0x") ? k : `0x${k}`) as Hex;
}
/** The name owner (registers names, deploys resolvers, holds admin on every resolver). */
export function owner(): PrivateKeyAccount {
  const k = process.env.SEPOLIA_PRIVATE_KEY;
  if (!k?.trim()) throw new Error("SEPOLIA_PRIVATE_KEY missing from .env");
  return privateKeyToAccount(hexKey(k));
}

// ---- local state: public addresses and tx hashes only ----
// Two name sets on Sepolia, one per Hedera network, so nothing ever switches:
//   main: <agent>.cleanhour.eth       -> Hedera mainnet (real USDC), governed by the Bloxchain Accounts
//   test: <agent>.test.cleanhour.eth  -> Hedera testnet (free to try)
export type Tree = "main" | "test";
export const treeFor = (network: string): Tree => (network === "mainnet" ? "main" : "test");
export const TEST_LABEL = "test";
export interface EnsState {
  tree?: Tree;
  prefix?: string; // "test" for the test tree: names are <agent>.test.<label>.eth
  parentRegistry?: string; // test tree: the main name's UserRegistry, which holds "test"
  label?: string;
  userRegistry?: string;
  registered?: string; // tx
  parentSet?: string; // tx
  subnames: Partial<Record<Subname, { tokenId?: string; resolver?: string; resolverSet?: string }>>;
}
const stateFile = (tree: Tree) => path.join(ROOT, "state", tree === "main" ? "ens-sepolia.json" : "ens-sepolia-test.json");
/** The name set for `tree` (default: the one for the current NETWORK). */
export function loadEns(tree: Tree = treeFor(cfg.network)): EnsState {
  const f = stateFile(tree);
  const st: EnsState = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { subnames: {} };
  st.tree = tree;
  if (tree === "test") st.prefix = TEST_LABEL;
  return st;
}
export function saveEns(s: EnsState) {
  const f = stateFile(s.tree ?? treeFor(cfg.network));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify(s, null, 2)}\n`);
}
export const fullName = (s: EnsState, sub?: string) => {
  if (!s.label) throw new Error("no ENS name registered yet (run pnpm ens:setup)");
  const root = `${s.prefix ? `${s.prefix}.` : ""}${s.label}.eth`;
  return sub ? `${sub}.${root}` : root;
};
export const etherscanTx = (h: string) => `${ENS.explorer}/tx/${h}`;
