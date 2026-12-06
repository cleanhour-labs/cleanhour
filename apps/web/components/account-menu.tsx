"use client";
// The signed-in wallet: one button that opens a small menu with the address, its Hedera account and balances on
// the network the visitor chose (read from the public mirror node), and Copy, HashScan and Sign out.
// HashPack (or any outside wallet) first, else the person's Privy wallet. Nothing is signed here.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NET_COOKIE } from "@/lib/network";
import Link from "next/link";
import { usePrivy } from "@privy-io/react-auth";
import { Check, ChevronsUpDown, Copy, ExternalLink, LogIn, LogOut, Plus } from "lucide-react";
import { usePrivyOn } from "@/components/privy-root";
import { useSide } from "@/components/side-frame";
import { FundSheet } from "@/components/fund-sheet";
import type { Net } from "@/lib/network";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

interface Bal {
  account: string | null;
  hbar: number;
  usd: number | null;
}

interface Props {
  mirror: string;
  explorer: string;
  netLabel: string;
  usdToken: string | null;
  usdLabel: string;
  net: Net;
  /** "side": a full-width card in the sidebar that opens upwards. "bar": a round button in the phone header. */
  place: "side" | "bar";
  other: { net: Net; mirror: string; label: string };
}

/** The wallet's account on the other network, looked up only when it has none on this one. */
function useOtherAccount(addr: string | undefined, here: Bal | "none" | null, mirror: string) {
  const [acct, setAcct] = useState<string | null | undefined>(undefined); // undefined: not looked up
  useEffect(() => {
    if (here !== "none" || !addr) return setAcct(undefined);
    let stop = false;
    fetch(`${mirror}/api/v1/accounts/${addr}`, { signal: AbortSignal.timeout(8000) })
      .then(async (r) => (r.ok ? ((await r.json()) as { account?: string }).account ?? null : null))
      .catch(() => null)
      .then((a) => !stop && setAcct(a));
    return () => {
      stop = true;
    };
  }, [addr, here, mirror]);
  return acct;
}

function useBalance(addr: string | undefined, mirror: string, usdToken: string | null) {
  const [bal, setBal] = useState<Bal | "none" | null>(null);
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    if (!addr || !/^0x[0-9a-f]{40}$/.test(addr)) return;
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`${mirror}/api/v1/accounts/${addr}`, { signal: AbortSignal.timeout(8000) });
        if (r.status === 404) return !stop && setBal("none");
        const a = (await r.json()) as { account?: string; balance?: { balance?: number; tokens?: { token_id: string; balance: number }[] } };
        let usd: number | null = null;
        if (usdToken && a.account) {
          const t = a.balance?.tokens?.find((x) => x.token_id === usdToken);
          usd = t ? t.balance / 1e6 : 0;
        }
        if (!stop) setBal({ account: a.account ?? null, hbar: (a.balance?.balance ?? 0) / 1e8, usd });
      } catch {
        /* keep the last value */
      }
    };
    if (nonce === 0) setBal(null);
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [addr, mirror, usdToken, nonce]);
  return [bal, refresh] as const;
}

function Avatar({ size }: { size: number }) {
  return <span aria-hidden="true" className="shrink-0 rounded-full bg-[linear-gradient(135deg,var(--leaf),var(--green))]" style={{ width: size, height: size }} />;
}

function AccountMenuInner({ mirror, explorer, netLabel, usdToken, usdLabel, net, place, other }: Props) {
  const { ready, authenticated, user, logout } = usePrivy();
  const wallets = (user?.linkedAccounts ?? []).filter((a) => a.type === "wallet" && "chainType" in a && a.chainType === "ethereum") as { address: string; walletClientType?: string }[];
  const w = wallets.find((a) => a.walletClientType !== "privy") ?? wallets.find((a) => a.walletClientType === "privy");
  const addr = w?.address?.toLowerCase();
  const [bal, refresh] = useBalance(addr, mirror, usdToken);
  const otherAcct = useOtherAccount(addr, bal, other.mirror);
  const router = useRouter();
  const switchNet = () => {
    document.cookie = `${NET_COOKIE}=${other.net}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  const [open, setOpen] = useState(false);
  const [fund, setFund] = useState(false);
  const closeFund = useCallback(() => setFund(false), []);
  const [copied, setCopied] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { closed } = useSide();
  const rail = place === "side" && closed;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!ready) return null;
  if (!authenticated || !w)
    return (
      <Link
        href="/login"
        aria-label={rail ? "Sign in" : undefined}
        title={rail ? "Sign in" : undefined}
        className={
          rail
            ? "grid size-9 place-items-center rounded-[10px] border line bg-surface text-[11px] text-ink"
            : place === "side"
            ? "flex h-10 w-full items-center justify-center rounded-[10px] border line bg-surface text-[14px] text-ink transition-colors hover:border-ink/15"
            : "text-[13px] text-ink-2 transition-colors hover:text-ink"
        }
      >
        {rail ? <LogIn size={15} strokeWidth={1.6} aria-hidden="true" /> : "Sign in"}
      </Link>
    );
  const how = w.walletClientType && w.walletClientType !== "privy" ? `${w.walletClientType} wallet` : "Privy wallet";
  const status = leaving ? "Signing out" : bal === null ? "Reading balance" : bal === "none" ? (otherAcct ? `${other.label} account ${otherAcct}` : `No ${netLabel} account yet`) : (bal.account ?? "");
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {}
  };
  // Sign out here, where Privy is already running: clear our cookie and Privy's session together, then load /login
  // fresh so no signed-in state survives in memory.
  const signOut = async () => {
    if (leaving) return;
    setLeaving(true);
    setOpen(false);
    await Promise.allSettled([fetch("/api/session", { method: "DELETE" }), logout()]);
    window.location.replace("/login");
  };
  const addHbar = () => {
    setOpen(false);
    setFund(true);
  };

  const side = place === "side" && !rail;
  return (
    <div ref={root} className={`relative ${side ? "w-full" : rail ? "flex justify-center" : ""}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={side ? undefined : `Account ${short(w.address)}`}
        title={rail ? short(w.address) : undefined}
        onClick={() => setOpen((o) => !o)}
        className={
          side
            ? "flex w-full items-center gap-2.5 rounded-[12px] border line bg-surface px-2.5 py-2 text-left transition-colors hover:border-ink/15"
            : "grid size-9 place-items-center rounded-full border line bg-surface"
        }
      >
        <Avatar size={side ? 30 : 24} />
        {side ? (
          <>
            <span className="grid min-w-0 flex-1 leading-tight">
              <span className="num truncate text-[12px] text-ink">{short(w.address)}</span>
              <span className="truncate text-[12px] text-muted">{status}</span>
            </span>
            <ChevronsUpDown size={14} strokeWidth={1.6} className="shrink-0 text-muted" aria-hidden="true" />
          </>
        ) : null}
      </button>

      {open ? (
        <div
          role="menu"
          className={`absolute z-50 w-[288px] overflow-hidden rounded-[16px] border line bg-surface shadow-[0_12px_32px_-8px_rgb(21_22_26/0.18)] ${
            side ? "bottom-full left-0 mb-2" : rail ? "bottom-0 left-full ml-3" : "top-full right-0 mt-2"
          }`}
        >
          <div className="flex items-center gap-2.5 border-b line px-4 py-3.5">
            <Avatar size={32} />
            <span className="grid min-w-0 leading-tight">
              <span className="num truncate text-[13px] text-ink" title={w.address}>
                {short(w.address)}
              </span>
              <span className="text-[12px] text-muted">{how}</span>
            </span>
          </div>
          <div className="grid gap-1 border-b line px-4 py-3.5">
            <span className="text-[12px] text-muted">Hedera {netLabel.toLowerCase()}</span>
            {bal === null ? (
              <span className="text-[14px] text-ink-2">Reading balance</span>
            ) : bal === "none" ? (
              otherAcct ? (
                <>
                  <span className="text-[14px] font-medium">This is your {other.label.toLowerCase()} account</span>
                  <span className="num text-[12px] text-ink-2">{otherAcct}</span>
                  <span className="text-[12px] leading-5 text-muted">
                    HashPack signed you in with this account. To use {netLabel.toLowerCase()}, switch HashPack to your {netLabel.toLowerCase()} account and sign in again.
                  </span>
                  <button type="button" onClick={switchNet} className="mt-1.5 w-fit rounded-[8px] border line px-2.5 py-1 text-[12px] text-ink hover:bg-sunk">
                    View {other.label} instead
                  </button>
                </>
              ) : (
                <>
                  <span className="text-[14px] font-medium">No account for this wallet yet</span>
                  <span className="text-[12px] leading-5 text-ink-2">{otherAcct === undefined ? "Checking the other network" : "Add HBAR to create one."}</span>
                  {otherAcct === undefined ? null : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={addHbar}
                      className="mt-1.5 inline-flex h-9 w-full items-center justify-center rounded-[10px] bg-ink text-[14px] font-medium text-paper transition-colors hover:bg-night"
                    >
                      Add HBAR
                    </button>
                  )}
                </>
              )
            ) : (
              <>
                <span className="flex items-center justify-between gap-2">
                  <span className="num text-[14px] font-medium">{bal.account}</span>
                  {bal.account ? (
                    <button type="button" onClick={() => copy("acct", bal.account!)} className="text-[12px] font-medium text-ink underline underline-offset-2">
                      {copied === "acct" ? "Copied" : "Copy"}
                    </button>
                  ) : null}
                </span>
                <span className="num text-[12px] text-ink-2">
                  {bal.hbar.toFixed(2)} HBAR{bal.usd !== null ? ` · ${bal.usd.toFixed(2)} ${usdLabel}` : ""}
                </span>
                <button
                  type="button"
                  role="menuitem"
                  onClick={addHbar}
                  className="mt-1.5 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[10px] border line bg-surface text-[14px] font-medium text-ink transition-colors hover:border-ink/20"
                >
                  <Plus size={15} strokeWidth={1.6} aria-hidden="true" />
                  Add HBAR
                </button>
              </>
            )}
          </div>
          <div className="grid p-1.5">
            <button type="button" role="menuitem" onClick={() => copy("addr", w.address)} className="flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[14px] text-ink-2 hover:bg-sunk hover:text-ink">
              {copied === "addr" ? <Check size={15} strokeWidth={1.6} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.6} aria-hidden="true" />}
              {copied === "addr" ? "Copied" : "Copy address"}
            </button>
            {bal && bal !== "none" && bal.account ? (
              <a
                role="menuitem"
                href={`${explorer}/account/${bal.account}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-[14px] text-ink-2 hover:bg-sunk hover:text-ink"
              >
                <ExternalLink size={15} strokeWidth={1.6} aria-hidden="true" />
                Open on HashScan
              </a>
            ) : null}
            <button type="button" role="menuitem" onClick={signOut} className="flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[14px] text-ink hover:bg-sunk">
              <LogOut size={15} strokeWidth={1.6} aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      ) : null}
      {fund ? <FundSheet address={w.address} net={net} mirror={mirror} onClose={closeFund} onArrived={refresh} /> : null}
    </div>
  );
}

export function AccountMenu(props: Props) {
  return usePrivyOn() ? <AccountMenuInner {...props} /> : null;
}
