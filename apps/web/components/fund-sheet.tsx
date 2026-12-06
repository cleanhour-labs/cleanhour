"use client";
// Add HBAR: how to put the first HBAR on a Privy wallet so Hedera creates its account (Figma "Add HBAR" 96:3426…96:3567).
// Testnet points at the faucet. Mainnet teaches the one choice that goes wrong, the network, with an exchange and a
// card route. The sheet watches the mirror node and turns into "ready" when the account appears or the balance grows.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, X } from "lucide-react";
import type { Net } from "@/lib/network";

const FAUCET = "https://portal.hedera.com/faucet";
const HASHPACK = "https://www.hashpack.app";
const POLL_MS = 10_000;

type Read = { account: string; hbar: number } | "none";

async function readAccount(mirror: string, address: string): Promise<Read | null> {
  try {
    const r = await fetch(`${mirror}/api/v1/accounts/${address}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (r.status === 404) return "none";
    if (!r.ok) return null;
    const a = (await r.json()) as { account?: string; balance?: { balance?: number } };
    return a.account ? { account: a.account, hbar: (a.balance?.balance ?? 0) / 1e8 } : "none";
  } catch {
    return null;
  }
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    } catch {}
  };
  return { copied, copy };
}

function Address({ address }: { address: string }) {
  const { copied, copy } = useCopy();
  return (
    <div className="mt-2.5 flex h-12 items-center gap-2.5 rounded-[10px] bg-sunk pr-1.5 pl-3.5">
      <span className="num min-w-0 flex-1 truncate text-[13px] text-ink" title={address}>
        {address.slice(0, 12)}…{address.slice(-8)}
      </span>
      <button
        type="button"
        onClick={() => copy("addr", address)}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[8px] border line bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:border-ink/20"
      >
        {copied === "addr" ? <Check size={14} strokeWidth={1.8} aria-hidden="true" /> : null}
        {copied === "addr" ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Step({ n, title, body, children }: { n: number; title: string; body?: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3.5">
      <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-green-wash text-[12px] font-medium text-green">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-[22px] font-medium">{title}</p>
        {body ? <p className="mt-1 text-[14px] leading-[21px] text-ink-2">{body}</p> : null}
        {children}
      </div>
    </li>
  );
}

const outLink =
  "mt-2.5 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[10px] border line bg-surface text-[15px] font-medium text-ink transition-[border-color,transform] hover:border-ink/20 active:scale-[0.98]";

function Waiting() {
  return (
    <div className="flex items-center gap-2.5 rounded-[10px] bg-sunk px-3.5 py-3" role="status">
      <span className="size-2 shrink-0 animate-pulse rounded-full bg-sun" aria-hidden="true" />
      <span className="flex-1 text-[14px] text-ink-2">Waiting for HBAR to arrive</span>
      <span className="text-[12px] text-muted">Checks every 10 s</span>
    </div>
  );
}

function Warning() {
  return <p className="rounded-[10px] bg-coral-wash px-3 py-2.5 text-[13px] leading-[19px] text-coral-text">Send a small amount first. Transfers can&rsquo;t be reversed.</p>;
}

export function FundSheet({ address, net, mirror, onClose, onArrived }: { address: string; net: Net; mirror: string; onClose: () => void; onArrived?: () => void }) {
  const [route, setRoute] = useState<"exchange" | "card">("exchange");
  const [ready, setReady] = useState<{ account: string; hbar: number; created: boolean } | null>(null);
  const start = useRef<Read | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { copied, copy } = useCopy();
  // Kept in refs so a parent re-render doesn't restart the focus or the mirror polling.
  const close = useRef(onClose);
  const arrived = useRef(onArrived);
  useEffect(() => {
    close.current = onClose;
    arrived.current = onArrived;
  });

  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = overflow;
    };
  }, []);

  // Watch the mirror node. The first read is the baseline: a new account, or more HBAR than at the start, is "arrived".
  useEffect(() => {
    if (ready) return;
    let stop = false;
    const tick = async () => {
      const r = await readAccount(mirror, address);
      if (stop || r === null) return;
      if (start.current === null) {
        start.current = r;
        return;
      }
      const s = start.current;
      if (r !== "none" && (s === "none" || r.hbar > s.hbar)) {
        setReady({ ...r, created: s === "none" });
        arrived.current?.();
      }
    };
    void tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [address, mirror, ready]);

  const testnet = net === "testnet";
  const sheet = (
    <div className="fixed inset-0 z-[60] flex items-end justify-center md:items-center md:p-6">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-ink/40" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="fund-title"
        className="enter relative max-h-[92dvh] w-full overflow-y-auto rounded-t-[20px] bg-surface px-5 pt-5 pb-7 shadow-[0_-8px_32px_rgb(21_22_26/0.12)] md:w-[480px] md:rounded-[20px] md:border md:line md:p-7 md:shadow-[0_12px_32px_rgb(21_22_26/0.12)]"
      >
        <span aria-hidden="true" className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-ink/10 md:hidden" />
        {ready ? (
          <span className="mb-4 grid size-11 place-items-center rounded-full bg-green-wash text-green">
            <Check size={20} strokeWidth={2} aria-hidden="true" />
          </span>
        ) : null}
        <div className="flex items-start justify-between gap-4">
          <h2 id="fund-title" className="text-[22px] leading-7 font-medium tracking-[-0.01em]">
            {ready ? (ready.created ? "Your Hedera account is ready" : "HBAR arrived") : testnet ? "Add test HBAR" : "Add HBAR"}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mt-0.5 -mr-1.5 grid size-8 shrink-0 place-items-center rounded-[8px] text-ink-2 transition-colors hover:bg-sunk hover:text-ink"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        {ready ? (
          <>
            <p className="mt-1.5 text-[14px] leading-[21px] text-ink-2">Use the account ID for future exchange withdrawals. Exchanges always accept it.</p>
            <dl className="mt-5 rounded-[10px] border line">
              <div className="flex items-center gap-3 border-b line px-3.5 py-3.5">
                <dt className="flex-1 text-[14px] text-muted">Account</dt>
                <dd className="num text-[14px] text-ink">{ready.account}</dd>
                <button type="button" onClick={() => copy("acct", ready.account)} className="text-[13px] font-medium text-ink underline underline-offset-2">
                  {copied === "acct" ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="flex items-center gap-3 px-3.5 py-3.5">
                <dt className="flex-1 text-[14px] text-muted">Balance</dt>
                <dd className="num text-[14px] font-medium">{ready.hbar.toFixed(2)} HBAR</dd>
              </div>
            </dl>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 inline-flex h-12 w-full items-center justify-center rounded-[10px] bg-ink text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]"
            >
              Done
            </button>
          </>
        ) : testnet ? (
          <>
            <p className="mt-1.5 text-[14px] leading-[21px] text-ink-2">Free from the Hedera faucet, up to 100 a day. The first HBAR creates your Hedera account.</p>
            <ol className="mt-5 grid gap-5">
              <Step n={1} title="Copy your address">
                <Address address={address} />
              </Step>
              <Step n={2} title="Open the Hedera faucet" body="Paste the address and ask for HBAR. No sign-up needed.">
                <a href={FAUCET} target="_blank" rel="noreferrer" className={outLink}>
                  Open the faucet
                  <ArrowUpRight size={16} strokeWidth={1.6} aria-hidden="true" />
                </a>
              </Step>
            </ol>
            <div className="mt-5">
              <Waiting />
            </div>
          </>
        ) : (
          <>
            <p className="mt-1.5 text-[14px] leading-[21px] text-ink-2">Your wallet needs HBAR to get a Hedera account and pay fees.</p>
            <div role="tablist" aria-label="How to add HBAR" className="mt-5 flex gap-1 rounded-[10px] bg-sunk p-1">
              {(
                [
                  ["exchange", "From an exchange"],
                  ["card", "With a card"],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={route === k}
                  onClick={() => setRoute(k)}
                  className={`flex h-9 flex-1 items-center justify-center rounded-[8px] text-[14px] transition-colors ${route === k ? "bg-surface font-medium text-ink shadow-[0_1px_2px_rgb(21_22_26/0.08)]" : "text-ink-2 hover:text-ink"}`}
                >
                  {l}
                </button>
              ))}
            </div>
            {route === "exchange" ? (
              <ol className="mt-5 grid gap-5">
                <Step n={1} title="Buy HBAR on your exchange" />
                <Step n={2} title="Withdraw on the Hedera network" body="Pick these when the exchange asks.">
                  <dl className="mt-2.5 grid gap-2.5 rounded-[10px] border line p-3.5 text-[14px]">
                    <div className="flex gap-2">
                      <dt className="w-16 shrink-0 text-[13px] text-muted">Network</dt>
                      <dd>
                        <span className="font-medium">Hedera (HBAR)</span>
                        <span className="mt-1.5 block text-coral-text">Not BNB Smart Chain or <span className="whitespace-nowrap">BEP-20</span></span>
                      </dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="w-16 shrink-0 text-[13px] text-muted">Memo</dt>
                      <dd className="font-medium">Leave blank</dd>
                    </div>
                  </dl>
                </Step>
                <Step n={3} title="Paste your address" body="If the exchange won’t take a 0x address, use the card route.">
                  <Address address={address} />
                </Step>
              </ol>
            ) : (
              <ol className="mt-5 grid gap-5">
                <Step n={1} title="Buy HBAR in HashPack" body="HashPack sells HBAR by card through MoonPay or Banxa. It usually lands in about 30 minutes.">
                  <a href={HASHPACK} target="_blank" rel="noreferrer" className={outLink}>
                    Get HashPack
                    <ArrowUpRight size={16} strokeWidth={1.6} aria-hidden="true" />
                  </a>
                </Step>
                <Step n={2} title="Send it to your address" body="In HashPack, choose Send and paste this address.">
                  <Address address={address} />
                </Step>
              </ol>
            )}
            <div className="mt-5 grid gap-3">
              <Warning />
              <Waiting />
            </div>
          </>
        )}
      </section>
    </div>
  );
  return typeof document === "undefined" ? null : createPortal(sheet, document.body);
}
