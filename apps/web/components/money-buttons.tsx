"use client";
// Two owner-only controls that move money. Shown only to the signed-in owner (from their own `me` list); the agent
// service checks ownership again and picks every account itself. Withdraw: the plant's earnings go to the owner's own
// HashPack account. Spending limit: the owner's HashPack signs a new USDC allowance for their agent (0 = stop).
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Coins, PenLine, Power } from "lucide-react";
import { usePrivyOn } from "@/components/privy-root";
import { usePrivyWallet } from "@/lib/privy-wallet";
import { hashpackSigner } from "@/components/approve-button";
import type { Net } from "@/lib/network";

type Call = ReturnType<typeof usePrivyWallet>["call"];

/** Is `name` one of the signed-in person's own (non-fleet) plants or owner-funded agents? */
function useMine(kind: "plants" | "agents" | "anyAgent", name: string) {
  const w = usePrivyWallet();
  const [mine, setMine] = useState(false);
  const { ready, authenticated, call } = w;
  useEffect(() => {
    if (!ready || !authenticated) return;
    call<{ plants?: { name: string; fleet?: boolean }[]; agents?: { name: string; custody?: string }[] }>("me")
      .then((r) =>
        setMine(kind === "plants"
            ? !!r.plants?.some((p) => p.name === name && !p.fleet)
            : !!r.agents?.some((a) => a.name === name && (kind === "anyAgent" || a.custody === "owner"))),
      )
      .catch(() => setMine(false));
  }, [ready, authenticated, call, kind, name]);
  return { mine: ready && authenticated && mine, call };
}

const errText = (e: unknown) => {
  const m = (e as Error)?.message ?? String(e);
  return /reject|denied|cancel/i.test(m) ? "Cancelled in the wallet" : m.slice(0, 200);
};

function WithdrawInner({ plant, net, explorer }: { plant: string; net: Net; explorer: string }) {
  const { mine, call } = useMine("plants", plant);
  const unit = net === "mainnet" ? "USDC" : "test USD";
  const [p, setP] = useState<{ available: string; kept: string; to: string } | null>(null);
  const [state, setState] = useState<{ k: "idle" | "confirm" | "busy" | "done" | "error"; msg?: string; tx?: string; amount?: string }>({ k: "idle" });
  const load = useCallback(
    () =>
      call<{ available: string; kept: string; to: string }>(`plants/${plant}/withdraw`)
        .then(setP)
        .catch((e) => setState({ k: "error", msg: errText(e) })),
    [call, plant],
  );
  useEffect(() => {
    if (mine) void load();
  }, [mine, load]);
  if (!mine) return null;

  const send = async () => {
    setState({ k: "busy", msg: "Sending" });
    try {
      const r = await call<{ amount: string; to: string; tx: string }>(`plants/${plant}/withdraw`, {});
      setState({ k: "done", tx: r.tx, amount: r.amount });
      setTimeout(() => void load(), 6000);
    } catch (e) {
      setState({ k: "error", msg: errText(e) });
    }
  };
  const nothing = !p || Number(p.available) <= 0;
  return (
    <section className="panel mt-4 p-5 md:p-6">
      <h2 className="panel-title mb-3">Your earnings</h2>
      {p ? (
        <p className="text-[14px]">
          <span className="fig">{p.available}</span> {unit} you can withdraw to your account <span className="num">{p.to}</span>. {p.kept} {unit} stays on the plant for its issuance fees; its HBAR stays for network fees.
        </p>
      ) : state.k !== "error" ? (
        <p className="text-[14px] text-muted">Checking the plant&apos;s balance</p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {state.k === "done" ? (
          <a href={`${explorer}/transaction/${state.tx}`} target="_blank" rel="noreferrer" className="approve-done">
            Sent {state.amount} {unit} <ArrowUpRight size={14} strokeWidth={1.8} aria-hidden="true" />
          </a>
        ) : state.k === "confirm" && p ? (
          <>
            <p className="w-full text-[14px]">
              Send {p.available} {unit} to {p.to}? This can&apos;t be undone. {p.kept} stays for fees.
            </p>
            <button type="button" onClick={send} className="approve-btn">
              <Coins size={16} strokeWidth={1.8} aria-hidden="true" /> Yes, send it
            </button>
            <button type="button" onClick={() => setState({ k: "idle" })} className="inline-flex h-9 items-center rounded-[8px] border line px-3 text-[13px]">
              Cancel
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setState({ k: "confirm" })} disabled={nothing || state.k === "busy"} className="approve-btn">
            <Coins size={16} strokeWidth={1.8} aria-hidden="true" />
            {state.k === "busy" ? state.msg : "Withdraw earnings"}
          </button>
        )}
      </div>
      {state.k === "error" ? <p className="mt-2 text-[13px] text-coral-text">{state.msg}</p> : null}
      {p && nothing && state.k !== "done" ? <p className="mt-2 text-[12px] text-muted">Nothing to withdraw yet: earnings show here once certificates sell.</p> : null}
    </section>
  );
}

export function WithdrawEarnings(props: { plant: string; net: Net; explorer: string }) {
  return usePrivyOn() ? <WithdrawInner {...props} /> : null;
}

interface Current {
  owner: string;
  spender: string;
  granted: string;
  remaining: string;
  set?: { usd: string; days: number; tx: string };
  choices: { days: number; usd: string }[];
}
const two = (x: string) => Number(x).toFixed(2);

function SpendingInner({ agent, net, explorer }: { agent: string; net: Net; explorer: string }) {
  const { mine, call } = useMine("agents", agent);
  const [cur, setCur] = useState<Current | null>(null);
  const [days, setDays] = useState(7);
  const [state, setState] = useState<{ k: "idle" | "busy" | "done" | "error"; msg?: string; tx?: string; usd?: string; days?: number }>({ k: "idle" });
  const load = useCallback(
    () =>
      call<Current>(`agents/${agent}/allowance`)
        .then(setCur)
        .catch((e) => setState({ k: "error", msg: errText(e) })),
    [call, agent],
  );
  useEffect(() => {
    if (mine) void load();
  }, [mine, load]);
  if (!mine) return null;

  const run = async () => {
    try {
      setState({ k: "busy", msg: "Preparing" });
      const r = await call<{ bytes: string; summary: string; payer: string }>(`agents/${agent}/allowance`, { days });
      setState({ k: "busy", msg: `Confirm in HashPack: ${r.summary}` });
      const signer = await hashpackSigner(net, r.payer);
      const { Transaction } = await import("@hiero-ledger/sdk");
      // HashPack sometimes submits but never answers the page: stop waiting after 45 s; the confirm step reads the ledger.
      await Promise.race([Transaction.fromBytes(Buffer.from(r.bytes, "base64")).executeWithSigner(signer), new Promise((ok) => setTimeout(ok, 45_000))]);
      setState({ k: "busy", msg: "Sent. Checking it on the ledger" });
      for (let i = 0; i < 10; i++) {
        await new Promise((ok) => setTimeout(ok, 4000));
        try {
          const c = await call<{ tx: string; usd: string; days: number }>(`agents/${agent}/allowance/confirm`, {});
          setState({ k: "done", tx: c.tx, usd: c.usd, days: c.days });
          setTimeout(() => void load(), 5000);
          return;
        } catch (e) {
          if (!/not on the ledger yet/.test((e as Error).message)) throw e;
        }
      }
      throw new Error("not confirmed yet: reload this page in a minute");
    } catch (e) {
      setState({ k: "error", msg: errText(e) });
    }
  };
  const pick = cur?.choices.find((c) => c.days === days);
  return (
    <section className="panel mt-4 p-5 md:p-6">
      <h2 className="panel-title mb-3">Spending limit</h2>
      {cur ? (
        <p className="text-[14px]">
          It may still spend <span className="fig">{two(cur.remaining)}</span> of the <span className="num">{two(cur.granted)}</span> USDC your account <span className="num">{cur.owner}</span> allowed it
          {cur.set ? ` (last set from here: ${cur.set.days === 0 ? "stopped" : `${cur.set.days} days`})` : ""}.
        </p>
      ) : state.k !== "error" ? (
        <p className="text-[14px] text-muted">Reading the allowance</p>
      ) : null}
      {cur && state.k !== "done" ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="field">
            New limit
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} disabled={state.k === "busy"}>
              {cur.choices.map((c) => (
                <option key={c.days} value={c.days}>
                  {c.days === 0 ? "Stop spending (0 USDC)" : `${c.days} days of budget (${c.usd} USDC)`}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={run} disabled={state.k === "busy"} className="approve-btn">
            <PenLine size={16} strokeWidth={1.8} aria-hidden="true" />
            {state.k === "busy" ? state.msg : "Sign in HashPack"}
          </button>
        </div>
      ) : null}
      {cur && pick && state.k !== "done" ? (
        <p className="mt-2 text-[12px] text-muted">
          {pick.days === 0 ? "Your agent stops buying: the allowance becomes 0." : `Replaces the current limit with ${pick.usd} USDC.`} Your wallet signs and pays the network fee (about 0.05 USD in HBAR).
        </p>
      ) : null}
      {state.k === "done" ? (
        <a href={`${explorer}/transaction/${state.tx}`} target="_blank" rel="noreferrer" className="approve-done mt-3">
          {state.days === 0 ? "Spending stopped" : `Limit set to ${state.usd} USDC`} <ArrowUpRight size={14} strokeWidth={1.8} aria-hidden="true" />
        </a>
      ) : null}
      {state.k === "error" ? <p className="mt-2 text-[13px] text-coral-text">{state.msg}</p> : null}
    </section>
  );
}

export function SpendingLimit(props: { agent: string; net: Net; explorer: string }) {
  return usePrivyOn() ? <SpendingInner {...props} /> : null;
}

/** Retire: the agent stops buying from the next hour; an owner-funded agent's leftover HBAR goes back to its owner. */
function RetireInner({ agent, ownerFunded, explorer }: { agent: string; ownerFunded: boolean; explorer: string }) {
  const { mine, call } = useMine("anyAgent", agent);
  const [state, setState] = useState<{ k: "idle" | "confirm" | "busy" | "done" | "error"; msg?: string; tx?: string }>({ k: "idle" });
  if (!mine) return null;
  const retire = async () => {
    setState({ k: "busy" });
    try {
      const r = await call<{ already?: boolean; refundHbar?: string; to?: string; tx?: string }>(`agents/${agent}/retire`, {});
      setState({
        k: "done",
        msg: r.already ? "Already retired." : r.tx ? `Retired. ${r.refundHbar} HBAR went back to your account ${r.to}.` : "Retired. It stops buying from the next hour.",
        tx: r.tx,
      });
    } catch (e) {
      setState({ k: "error", msg: errText(e) });
    }
  };
  return (
    <section className="panel mt-4 p-5 md:p-6">
      <h2 className="panel-title flex items-center gap-2">
        <Power size={16} strokeWidth={1.6} aria-hidden="true" /> Retire this agent
      </h2>
      <p className="mt-1 text-[14px] leading-[21px] text-ink-2">
        It stops buying from the next hour.
        {ownerFunded ? " Stop its spending first (Spending limit above); then whatever HBAR it has left goes back to your own account." : null}
      </p>
      {state.k === "idle" ? (
        <button type="button" onClick={() => setState({ k: "confirm" })} className="mt-3 w-fit rounded-[10px] border line px-3 py-2 text-[14px] text-ink hover:bg-sunk">
          Retire {agent}
        </button>
      ) : null}
      {state.k === "confirm" ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-[14px] text-ink">Retire {agent}? This can&apos;t be undone.</span>
          <button type="button" onClick={retire} className="approve-btn">
            Yes, retire it
          </button>
          <button type="button" onClick={() => setState({ k: "idle" })} className="text-[14px] text-ink-2 underline underline-offset-2">
            Cancel
          </button>
        </div>
      ) : null}
      {state.k === "busy" ? <p className="mt-3 text-[14px] text-ink-2">Retiring…</p> : null}
      {state.k === "done" ? (
        <p className="mt-3 text-[14px] text-ink">
          {state.msg}{" "}
          {state.tx ? (
            <a href={`${explorer}/transaction/${state.tx}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2">
              HashScan <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
            </a>
          ) : null}
        </p>
      ) : null}
      {state.k === "error" ? <p className="mt-3 text-[13px] text-coral-text">{state.msg}</p> : null}
    </section>
  );
}

export function RetireAgent(props: { agent: string; ownerFunded: boolean; explorer: string }) {
  return usePrivyOn() ? <RetireInner {...props} /> : null;
}
