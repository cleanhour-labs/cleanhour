"use client";
import { NeedsPrivy } from "@/components/privy-root";
// Make a buyer agent: sign in (email, Google, HashPack or any wallet), set its rules and budget, and sign once with
// the Privy wallet. That signature makes the wallet the agent's approver: the vault's second key. We then create and
// fund the agent on Hedera testnet, and the always-on runner starts it within a minute.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, Trash2, Wallet } from "lucide-react";
import { signupHash, usePrivyWallet } from "@/lib/privy-wallet";

interface Job {
  id: string;
  kWh: string;
  hours: string;
  earliest: string;
  deadline: string;
}

const STEPS = ["Sign in", "Rules and budget", "Approve with your wallet", "Agent funded and running"];

function JoinFormInner() {
  const w = usePrivyWallet();
  const router = useRouter();
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("3000");
  const [base, setBase] = useState("0.3");
  const [threshold, setThreshold] = useState("0.50");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [invite, setInvite] = useState("");
  const [state, setState] = useState<{ k: "idle" | "busy" | "error"; msg?: string }>({ k: "idle" });

  const step = !w.authenticated ? 0 : state.k === "busy" && state.msg?.startsWith("Creating") ? 3 : state.k === "busy" ? 2 : 1;
  const nameOk = /^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/.test(name);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!w.authenticated) return w.login();
    if (!nameOk) return setState({ k: "error", msg: "Name: 3 to 24 lowercase letters, digits or -" });
    try {
      setState({ k: "busy", msg: "Confirm in your Privy wallet" });
      const signature = await w.signHash(signupHash(name, w.userId!));
      setState({ k: "busy", msg: "Creating the agent, its vault and audit trail on Hedera" });
      const rules = {
        budgetNGN: Number(budget),
        approvalThresholdUSD: threshold,
        load: { baseKwh: Number(base), jobs: jobs.map((j) => ({ id: j.id, kWh: Number(j.kWh), hours: Number(j.hours), earliest: Number(j.earliest), deadline: Number(j.deadline) })) },
      };
      await w.call("join/buyer", { invite, name, rules, signature });
      router.push(`/buyer/${name}?new=1`);
    } catch (err) {
      const m = (err as Error).message ?? String(err);
      setState({ k: "error", msg: /reject|denied|cancel/i.test(m) ? "Cancelled in the wallet" : m.slice(0, 200) });
    }
  };

  const setJob = (i: number, k: keyof Job, v: string) => setJobs((js) => js.map((j, n) => (n === i ? { ...j, [k]: v } : j)));

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="grid gap-5">
        <section className="panel grid gap-4 p-5 md:p-6">
          <h2 className="panel-title">Your agent</h2>
          <label className="field">
            Name
            <input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24))} placeholder="kemi-home" autoComplete="off" required />
            <small>It acts and signs as this name. Lowercase letters, digits and -.</small>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field">
              Daily budget (₦)
              <input inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, "").slice(0, 5))} required />
              <small>A hard cap. Converted to USD at the day&apos;s rate; the agent never spends past it.</small>
            </label>
            <label className="field">
              Ask me above (USD)
              <input inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value.replace(/[^\d.]/g, "").slice(0, 5))} required />
              <small>Any buy above this waits for your one-click approval.</small>
            </label>
          </div>
        </section>

        <section className="panel grid gap-4 p-5 md:p-6">
          <h2 className="panel-title">What it buys for</h2>
          <label className="field">
            Base load (kWh every hour)
            <input inputMode="decimal" value={base} onChange={(e) => setBase(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))} required />
            <small>A home is about 0.3. Each hour the agent buys certificates that cover this from clean plants.</small>
          </label>
          {jobs.map((j, i) => (
            <div key={i} className="grid gap-3 rounded-[12px] border line p-4 sm:grid-cols-5">
              <label className="field sm:col-span-2">
                Movable job
                <input value={j.id} onChange={(e) => setJob(i, "id", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24))} placeholder="laundry" required />
              </label>
              <label className="field">
                kWh
                <input inputMode="decimal" value={j.kWh} onChange={(e) => setJob(i, "kWh", e.target.value.replace(/[^\d.]/g, ""))} required />
              </label>
              <label className="field">
                After (h)
                <input inputMode="numeric" value={j.earliest} onChange={(e) => setJob(i, "earliest", e.target.value.replace(/\D/g, "").slice(0, 2))} required />
              </label>
              <label className="field">
                Done by (h)
                <input inputMode="numeric" value={j.deadline} onChange={(e) => setJob(i, "deadline", e.target.value.replace(/\D/g, "").slice(0, 2))} required />
              </label>
              <div className="flex items-center justify-between sm:col-span-5">
                <small className="text-[12px] text-muted">Runs {j.hours} hour{j.hours === "1" ? "" : "s"}; the agent moves it to the cleanest hours in that window (Lagos time).</small>
                <button type="button" onClick={() => setJobs((js) => js.filter((_, n) => n !== i))} className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink">
                  <Trash2 size={13} /> Remove
                </button>
              </div>
            </div>
          ))}
          {jobs.length < 2 ? (
            <button type="button" onClick={() => setJobs((js) => [...js, { id: js.length ? "dishwasher" : "laundry", kWh: "2", hours: "1", earliest: "9", deadline: "17" }])} className="inline-flex w-fit items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink">
              <Plus size={14} /> Add a job it can move to a cleaner hour
            </button>
          ) : null}
        </section>

        <section className="panel grid gap-4 p-5 md:p-6">
          <label className="field">
            Invite code
            <input value={invite} onChange={(e) => setInvite(e.target.value.slice(0, 64))} autoComplete="off" required />
            <small>Sign-up is open on testnet with a code while the market is small.</small>
          </label>
          <button type="submit" disabled={state.k === "busy" || !w.ready} className="approve-btn w-full sm:w-fit">
            <Wallet size={16} strokeWidth={1.8} aria-hidden="true" />
            {!w.authenticated ? "Sign in to continue" : state.k === "busy" ? state.msg : "Create my agent"}
          </button>
          {state.k === "error" ? <p className="text-[13px] text-coral-text">{state.msg}</p> : null}
          {w.authenticated ? (
            <p className="text-[12px] text-muted">
              Your Privy wallet signs once to become the approver{w.outside ? ` (you signed in with ${w.outside.walletClientType}; approvals use your Privy wallet)` : ""}. Nothing is spent from it: we pay the network fees.
            </p>
          ) : null}
        </section>
      </div>

      <aside className="panel h-fit p-5 md:p-6">
        <h2 className="panel-title mb-4">How it works</h2>
        <ol className="grid gap-3">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-3 text-[13px]">
              <span className="step-dot num" data-on={i < step}>
                {i < step ? <Check size={12} strokeWidth={2.4} /> : i + 1}
              </span>
              <span className={i <= step ? "text-ink" : "text-muted"}>{s}</span>
            </li>
          ))}
        </ol>
        <p className="mt-5 text-[12px] leading-5 text-muted">
          We create three accounts on Hedera testnet: the agent, a treasury it may spend from up to your daily cap, and a vault that needs both the agent and your wallet. We fund them with test USD (3 days of your budget, no real value) and HBAR for fees. Certificates are demo attestations.
        </p>
      </aside>
    </form>
  );
}

export function JoinForm() {
  return (
    <NeedsPrivy>
      <JoinFormInner />
    </NeedsPrivy>
  );
}
