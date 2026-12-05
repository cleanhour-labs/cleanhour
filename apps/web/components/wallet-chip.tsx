"use client";
// The signed-in wallet in the header: its address (truncated) and, underneath, its Hedera account and balances on
// the network the visitor chose, read from the public mirror node. HashPack (or any outside wallet) first, else the
// person's Privy wallet. Nothing is signed here.
import { useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { usePrivyOn } from "@/components/privy-root";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

interface Bal {
  account: string | null;
  hbar: number;
  usd: number | null;
}

function WalletChipInner({ mirror, usdToken, usdLabel }: { mirror: string; usdToken: string | null; usdLabel: string }) {
  const { ready, authenticated, user } = usePrivy();
  const wallets = (user?.linkedAccounts ?? []).filter((a) => a.type === "wallet" && "chainType" in a && a.chainType === "ethereum") as { address: string; walletClientType?: string }[];
  const w = wallets.find((a) => a.walletClientType !== "privy") ?? wallets.find((a) => a.walletClientType === "privy");
  const [bal, setBal] = useState<Bal | "none" | null>(null);
  const addr = w?.address?.toLowerCase();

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
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [addr, mirror, usdToken]);

  const [open, setOpen] = useState(false);
  if (!ready) return null;
  if (!authenticated || !w)
    return (
      <Link href="/login" className="text-[13px] text-ink-2 transition-colors hover:text-ink">
        Sign in
      </Link>
    );
  const line = bal === null ? "reading…" : bal === "none" ? "no Hedera account" : `${bal.hbar.toFixed(2)} HBAR${bal.usd !== null ? ` · ${bal.usd.toFixed(2)} ${usdLabel}` : ""}`;
  return (
    <span className="relative" onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-[10px] border line px-2.5 py-1 text-left transition-colors hover:bg-sunk">
        <Wallet size={14} strokeWidth={1.6} className="shrink-0 text-ink-2" />
        <span className="grid leading-tight">
          <span className="num text-[12px] text-ink">{short(w.address)}</span>
          <span className="num max-w-[150px] truncate text-[10.5px] text-muted">{line}</span>
        </span>
      </button>
      {open ? (
        <span className="absolute top-full right-0 z-40 pt-2">
          <span className="block w-72 rounded-[14px] border line bg-surface p-3 text-[12px] shadow-[0_16px_40px_-16px_rgba(0,0,0,0.4)]">
            <span className="block text-muted">{w.walletClientType && w.walletClientType !== "privy" ? `${w.walletClientType} wallet` : "Privy wallet"}</span>
            <span className="num mt-0.5 block break-all text-ink">{w.address}</span>
            <span className="mt-2 block text-muted">Hedera account</span>
            <span className="num block text-ink">{bal && bal !== "none" ? (bal.account ?? "-") : bal === "none" ? "none on this network" : "…"}</span>
            {bal && bal !== "none" ? (
              <span className="num mt-2 block text-ink">
                {bal.hbar.toFixed(4)} HBAR{bal.usd !== null ? ` · ${bal.usd.toFixed(4)} ${usdLabel}` : ""}
              </span>
            ) : null}
            <Link href="/login?signout=1" className="mt-3 block rounded-[8px] border line px-3 py-1.5 text-center text-[13px] text-ink-2 transition-colors hover:bg-paper hover:text-ink">
              Sign out
            </Link>
          </span>
        </span>
      ) : null}
    </span>
  );
}

export function WalletChip(props: { mirror: string; usdToken: string | null; usdLabel: string }) {
  return usePrivyOn() ? <WalletChipInner {...props} /> : null;
}
