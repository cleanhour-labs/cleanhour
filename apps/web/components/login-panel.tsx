"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";

/** Sign-in with Privy: email, Google or a wallet (HashPack too). Everyone also gets a Privy wallet: its key approves
 * their agent's large buys (it signs the raw Hedera transaction hash, which an outside wallet cannot). */
export function LoginPanel({ appId, next, signout }: { appId: string | null; next: string; signout: boolean }) {
  if (!appId) {
    return (
      <div>
        <h1 className="text-[24px] leading-8 font-medium tracking-[-0.01em]">Sign in to Cleanhour</h1>
        <p className="mt-2 text-[14px] text-ink-2">Sign-in is off on this deployment</p>
        <Link href={next} className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-[10px] bg-ink text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
          Open the demo
        </Link>
      </div>
    );
  }
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["email", "google", "wallet"],
        appearance: { theme: "light", accentColor: "#15161a", landingHeader: "Sign in to Cleanhour", showWalletLoginFirst: false },
        embeddedWallets: { ethereum: { createOnLogin: "all-users" } },
      }}
    >
      <PrivyLogin next={next} signout={signout} />
    </PrivyProvider>
  );
}

function PrivyLogin({ next, signout }: { next: string; signout: boolean }) {
  const { ready, authenticated, login, logout, getAccessToken } = usePrivy();
  const router = useRouter();
  const [status, setStatus] = useState<"idle" | "working" | "error">("idle");
  const busy = useRef(false);

  // Signing out clears both our session cookie and Privy's own session.
  useEffect(() => {
    if (!signout || !ready || busy.current) return;
    busy.current = true;
    (async () => {
      await fetch("/api/session", { method: "DELETE" });
      if (authenticated) await logout();
      busy.current = false;
      router.replace("/login");
    })();
  }, [signout, ready, authenticated, logout, router]);

  // Once Privy says the person is signed in, the server checks the token and sets the session.
  useEffect(() => {
    if (signout || !ready || !authenticated || busy.current) return;
    busy.current = true;
    setStatus("working");
    (async () => {
      const token = await getAccessToken();
      const res = token ? await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }) : null;
      if (res?.ok) router.replace(next);
      else {
        busy.current = false;
        setStatus("error");
      }
    })();
  }, [signout, ready, authenticated, getAccessToken, next, router]);

  return (
    <div>
      <h1 className="text-[24px] leading-8 font-medium tracking-[-0.01em]">Sign in to Cleanhour</h1>
      <button
        type="button"
        onClick={() => login()}
        disabled={!ready || status === "working" || signout}
        className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-[10px] bg-ink text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98] disabled:cursor-default"
      >
        {signout ? "Signing out" : status === "working" ? "Opening" : "Continue"}
      </button>
      {status === "error" ? <p className="mt-3 text-[14px] text-coral-text">Sign-in failed. Try again.</p> : null}
    </div>
  );
}
