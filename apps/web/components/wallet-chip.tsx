"use client";
// The signed-in wallet in the header: its address (truncated) and, underneath, its Hedera account and balances on
// the network the visitor chose, read from the public mirror node. HashPack (or any outside wallet) first, else the
// person's Privy wallet. Nothing is signed here.
import { useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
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

  if (!ready || !authenticated || !w) return null;
  return (
    <span className="hidden items-center gap-2 rounded-[10px] border line px-2.5 py-1 lg:flex" title={`${w.address}${bal && bal !== "none" && bal.account ? ` · Hedera ${bal.account}` : ""}`}>
      <Wallet size={14} strokeWidth={1.6} className="text-ink-2" />
      <span className="grid leading-tight">
        <span className="num text-[12px] text-ink">{short(w.address)}</span>
        <span className="num text-[11px] text-muted">
          {bal === null
            ? "reading balance"
            : bal === "none"
              ? "no Hedera account here"
              : `${bal.account ?? ""} · ${bal.hbar.toFixed(2)} HBAR${bal.usd !== null ? ` · ${bal.usd.toFixed(2)} ${usdLabel}` : ""}`}
        </span>
      </span>
    </span>
  );
}

export function WalletChip(props: { mirror: string; usdToken: string | null; usdLabel: string }) {
  return usePrivyOn() ? <WalletChipInner {...props} /> : null;
}
