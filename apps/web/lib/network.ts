// Which Hedera network the interface reads. The visitor picks it with the header switch (a cookie);
// everything network-specific lives here: the ENS root that lists the agents, the mirror node and HashScan.
export type Net = "testnet" | "mainnet";

export const NET_COOKIE = "cleanhour-net";
export const NETS: readonly Net[] = ["testnet", "mainnet"];

export const NET_INFO: Record<Net, { label: string; ensRoot: string; mirror: string; explorer: string }> = {
  testnet: { label: "Testnet", ensRoot: "test.cleanhour.eth", mirror: "https://testnet.mirrornode.hedera.com", explorer: "https://hashscan.io/testnet" },
  mainnet: { label: "Mainnet", ensRoot: "cleanhour.eth", mirror: "https://mainnet-public.mirrornode.hedera.com", explorer: "https://hashscan.io/mainnet" },
};

/** Anything other than exactly "mainnet" reads as testnet: no real funds unless asked for. */
export const netOf = (x: string | undefined | null): Net => (x === "mainnet" ? "mainnet" : "testnet");

/** Env overrides: CLEANHOUR_MIRROR / CLEANHOUR_ENS for testnet, CLEANHOUR_MAINNET_MIRROR / CLEANHOUR_MAINNET_ENS for mainnet. */
export function mirrorFor(net: Net, env: Record<string, string | undefined> = process.env): string {
  const over = net === "mainnet" ? env.CLEANHOUR_MAINNET_MIRROR : env.CLEANHOUR_MIRROR;
  return (over || NET_INFO[net].mirror).replace(/\/+$/, "");
}

export function explorerFor(net: Net) {
  const e = NET_INFO[net].explorer;
  return {
    tx: (id: string) => `${e}/transaction/${id}`,
    token: (id: string, serial?: number) => `${e}/token/${id}${serial !== undefined ? `/${serial}` : ""}`,
    topic: (id: string) => `${e}/topic/${id}`,
    account: (id: string) => `${e}/account/${id}`,
    schedule: (id: string) => `${e}/schedule/${id}`,
  };
}
