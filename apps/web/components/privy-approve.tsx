"use client";
import { NeedsPrivy } from "@/components/privy-root";
// One click: the agent service re-checks the waiting purchase on the ledger and hands back the hash of a
// ScheduleSign transaction (we pay its fee); the owner's Privy wallet signs that hash; the service checks the
// signature is the vault's owner key and submits. A visitor's click can't approve: their key isn't on the vault.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, PenLine } from "lucide-react";
import { usePrivyWallet } from "@/lib/privy-wallet";
import { ApproveButton } from "@/components/approve-button";
import type { Net } from "@/lib/network";

function PrivyApproveInner({ agent, scheduleId, explorer }: { agent: string; scheduleId: string; explorer: string }) {
  const w = usePrivyWallet();
  const router = useRouter();
  const [state, setState] = useState<{ k: "idle" | "busy" | "done" | "error"; msg?: string; tx?: string | null }>({ k: "idle" });
  const run = async () => {
    if (!w.authenticated) return w.login();
    try {
      setState({ k: "busy", msg: "Checking the purchase" });
      const p = await w.call<{ hash?: string; summary?: string; executed?: boolean }>("approve/prepare", { agent, scheduleId });
      if (p.executed) return setState({ k: "done", tx: null });
      setState({ k: "busy", msg: "Confirm in your wallet" });
      const signature = await w.signHash(p.hash!);
      setState({ k: "busy", msg: "Sending" });
      const r = await w.call<{ tx: string | null }>("approve/submit", { agent, scheduleId, signature });
      setState({ k: "done", tx: r.tx });
      setTimeout(() => router.refresh(), 5000);
    } catch (e) {
      const m = (e as Error)?.message ?? String(e);
      setState({ k: "error", msg: /reject|denied|cancel/i.test(m) ? "Cancelled in the wallet" : m.slice(0, 160) });
    }
  };
  if (state.k === "done")
    return state.tx ? (
      <a href={`${explorer}/transaction/${state.tx}`} target="_blank" rel="noreferrer" className="approve-done">
        Approved, payment sent <ArrowUpRight size={14} strokeWidth={1.8} aria-hidden="true" />
      </a>
    ) : (
      <span className="approve-done">Already approved</span>
    );
  return (
    <div className="grid gap-1.5">
      <button type="button" onClick={run} disabled={state.k === "busy"} className="approve-btn">
        <PenLine size={16} strokeWidth={1.8} aria-hidden="true" />
        {state.k === "busy" ? state.msg : w.authenticated ? "Approve" : "Sign in to approve"}
      </button>
      <p className={`text-[12px] ${state.k === "error" ? "text-coral-text" : "text-muted"}`}>
        {state.k === "error" ? state.msg : "Only the owner's wallet can approve. We pay the network fee."}
      </p>
    </div>
  );
}

export function PrivyApprove(props: { agent: string; scheduleId: string; explorer: string }) {
  return (
    <NeedsPrivy>
      <PrivyApproveInner {...props} />
    </NeedsPrivy>
  );
}

/** The owner's own Hedera account (HashPack) approves: the service checks the terms, then HashPack signs natively. */
function HashPackApproveInner({ agent, scheduleId, account, net, explorer }: { agent: string; scheduleId: string; account: string; net: Net; explorer: string }) {
  const w = usePrivyWallet();
  const precheck = async (): Promise<"ok" | "executed"> => {
    if (!w.authenticated) {
      w.login();
      throw new Error("Sign in first, then approve");
    }
    const p = await w.call<{ executed?: boolean }>("approve/prepare", { agent, scheduleId });
    return p.executed ? "executed" : "ok";
  };
  return <ApproveButton scheduleId={scheduleId} wallet={account} net={net} explorer={explorer} precheck={precheck} />;
}

export function HashPackApprove(props: { agent: string; scheduleId: string; account: string; net: Net; explorer: string }) {
  return (
    <NeedsPrivy>
      <HashPackApproveInner {...props} />
    </NeedsPrivy>
  );
}
