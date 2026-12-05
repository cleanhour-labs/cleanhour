"use client";
import { NeedsPrivy } from "@/components/privy-root";
// The signed-in person's own buyer agents (by their Privy account), or the way to make one.
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bot, Plus } from "lucide-react";
import { usePrivyWallet } from "@/lib/privy-wallet";

interface Mine {
  name: string;
  status: string;
  rules: { budgetNGN: number };
}

function MyAgentsInner({ signupOpen }: { signupOpen: boolean }) {
  const w = usePrivyWallet();
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { authenticated, ready, call } = w;
  useEffect(() => {
    if (!ready || !authenticated) return;
    call<{ agents: Mine[] }>("me")
      .then((r) => setMine(r.agents))
      .catch((e) => setError((e as Error).message));
  }, [ready, authenticated, call]);

  if (!signupOpen) return <p className="text-[14px] text-ink-2">On mainnet the market runs our own fleet with real USDC. Switch to Testnet to make your own agent.</p>;
  if (!ready) return <p className="text-[14px] text-muted">Loading</p>;
  if (!authenticated)
    return (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-[14px] text-ink-2">Sign in with email, Google or your wallet (HashPack works) to make your own buyer agent.</p>
        <button type="button" onClick={() => w.login()} className="approve-btn">
          Sign in
        </button>
      </div>
    );
  return (
    <div className="grid gap-3">
      {error ? <p className="text-[13px] text-coral-text">{error}</p> : null}
      {mine?.map((a) => (
        <Link key={a.name} href={`/buyer/${a.name}`} className="flex items-center justify-between rounded-[12px] border line px-4 py-3 transition-colors hover:bg-paper">
          <span className="flex items-center gap-2.5 text-[15px]">
            <Bot size={16} strokeWidth={1.6} />
            {a.name}
            <span className="text-[12px] text-muted">₦{a.rules.budgetNGN.toLocaleString("en-US")} a day</span>
          </span>
          <ArrowRight size={15} />
        </Link>
      ))}
      {mine && mine.length === 0 ? <p className="text-[14px] text-ink-2">You have no agent yet.</p> : null}
      <Link href="/buyer/new" className="approve-btn w-fit">
        <Plus size={16} strokeWidth={1.8} /> {mine?.length ? "Make another agent" : "Make my buyer agent"}
      </Link>
    </div>
  );
}

export function MyAgents(props: { signupOpen: boolean }) {
  return (
    <NeedsPrivy>
      <MyAgentsInner {...props} />
    </NeedsPrivy>
  );
}
