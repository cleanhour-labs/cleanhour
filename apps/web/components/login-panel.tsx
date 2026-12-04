"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";

/** Sign-in with Privy: email or Google, with a wallet made for the person, so there is nothing to install. */
export function LoginPanel({ appId, next, signout }: { appId: string | null; next: string; signout: boolean }) {
  if (!appId) {
    return (
      <div>
        <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.02em]">Sign in</h1>
        <p className="mt-3 text-[15px] leading-6 text-ink-2">Sign-in is not set up on this deployment yet, so the app is open as a demo. Nothing here can move money.</p>
        <Link href={next} className="mt-8 inline-flex h-12 w-full items-center justify-center rounded-[10px] bg-ink text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
          Continue to the demo
        </Link>
      </div>
    );
  }
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["email", "google", "wallet"],
        appearance: { theme: "light", accentColor: "#1e7a4e", landingHeader: "Sign in to Cleanhour" },
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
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
      <h1 className="text-[28px] leading-[1.15] font-medium tracking-[-0.02em]">Sign in</h1>
      <p className="mt-3 text-[15px] leading-6 text-ink-2">Use your email or Google. A wallet is made for you, so there is nothing to install. Already have a wallet? You can use that too.</p>
      <button
        type="button"
        onClick={() => login()}
        disabled={!ready || status === "working" || signout}
        className="mt-8 inline-flex h-12 w-full items-center justify-center rounded-[10px] bg-ink text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98] disabled:opacity-60"
      >
        {signout ? "Signing out" : status === "working" ? "Opening the app" : ready ? "Continue" : "Loading"}
      </button>
      {status === "error" ? <p className="mt-3 text-[14px] text-coral-text">Your sign-in could not be checked. Try again.</p> : null}
    </div>
  );
}
