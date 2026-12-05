"use client";
// The person's Privy wallet signs a raw 32-byte hash (secp256k1_sign): for Hedera that IS a transaction signature
// with that ECDSA key. Outside wallets (HashPack, MetaMask) can't sign raw hashes, so we always use the Privy one.
import { useCallback } from "react";
import { useCreateWallet, usePrivy, useWallets } from "@privy-io/react-auth";
import { keccak256, toBytes } from "viem";

/** Must match apps/onboard/src/keys.ts signupHash exactly. */
export const signupHash = (name: string, userId: string) => keccak256(toBytes(`Cleanhour: make my wallet the approver of agent ${name} (user ${userId})`));

export function usePrivyWallet() {
  const { ready, authenticated, user, login, getAccessToken } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const embedded = wallets.find((w) => w.walletClientType === "privy");

  const signHash = useCallback(
    async (hash: string): Promise<string> => {
      let w = embedded;
      if (!w) {
        await createWallet(); // signed in before every account got a Privy wallet
        throw new Error("Your Privy wallet was just created: click again");
      }
      const provider = await w.getEthereumProvider();
      const sig = (await provider.request({ method: "secp256k1_sign", params: [hash] })) as string;
      if (typeof sig !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new Error("the wallet returned no signature");
      return sig;
    },
    [embedded, createWallet],
  );

  /** Calls our server, which forwards to the agent service with a fresh Privy token. */
  const call = useCallback(
    async <T,>(path: string, body?: unknown): Promise<T> => {
      const token = await getAccessToken();
      if (!token) throw new Error("sign in first");
      const res = await fetch(`/api/agent/${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "x-privy-token": token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const j = (await res.json().catch(() => ({}))) as T & { error?: string };
      if (!res.ok) throw new Error(j.error ?? `failed (${res.status})`);
      return j;
    },
    [getAccessToken],
  );

  // The outside wallet they signed in with (e.g. HashPack), from the account record: present even when not connected now.
  const linked = (user?.linkedAccounts ?? []).find((a) => a.type === "wallet" && "walletClientType" in a && a.walletClientType !== "privy" && "chainType" in a && a.chainType === "ethereum") as
    | { address: string; walletClientType?: string }
    | undefined;
  return { linked: linked ? { address: linked.address, client: linked.walletClientType ?? "wallet" } : null, ready: ready && walletsReady, authenticated, userId: user?.id ?? null, login, wallet: embedded, outside: wallets.find((w) => w.walletClientType !== "privy") ?? null, signHash, call };
}
