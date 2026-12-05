"use client";
// One Privy provider for the product pages: sign-up and one-click approval use the person's Privy wallet.
// Without an app id (local demo) the Privy parts say sign-in is off instead of rendering.
import { createContext, useContext } from "react";
import { PrivyProvider } from "@privy-io/react-auth";

const PrivyOn = createContext(false);
export const usePrivyOn = () => useContext(PrivyOn);

export function PrivyRoot({ appId, children }: { appId: string | null; children: React.ReactNode }) {
  if (!appId) return <PrivyOn.Provider value={false}>{children}</PrivyOn.Provider>;
  return (
    <PrivyOn.Provider value={true}>
      <PrivyProvider
        appId={appId}
        config={{
          loginMethods: ["email", "google", "wallet"],
          appearance: { theme: "light", accentColor: "#15161a", landingHeader: "Sign in to Cleanhour", showWalletLoginFirst: false },
          embeddedWallets: { ethereum: { createOnLogin: "all-users" } },
        }}
      >
        {children}
      </PrivyProvider>
    </PrivyOn.Provider>
  );
}

/** Renders children only when Privy is set up. */
export function NeedsPrivy({ children }: { children: React.ReactNode }) {
  return usePrivyOn() ? <>{children}</> : <p className="text-[13px] text-muted">Sign-in is off on this deployment (no Privy app id), so agents can&apos;t be made or approved here.</p>;
}
