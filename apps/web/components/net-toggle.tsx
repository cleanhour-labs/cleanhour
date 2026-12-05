"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { NET_COOKIE, NET_INFO, NETS, type Net } from "@/lib/network";

/** Testnet or mainnet: the same screens, read from the other network. Remembered in a cookie for a year. */
export function NetToggle({ net, wide = false }: { net: Net; wide?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const pick = (n: Net) => {
    if (n === net) return;
    document.cookie = `${NET_COOKIE}=${n}; path=/; max-age=31536000; samesite=lax`;
    start(() => router.refresh());
  };
  return (
    <div role="radiogroup" aria-label="Hedera network" aria-busy={pending} className={`net-toggle ${wide ? "flex w-full [&>button]:flex-1" : ""} ${pending ? "opacity-60" : ""}`}>
      {NETS.map((n) => (
        <button key={n} type="button" role="radio" aria-checked={n === net} onClick={() => pick(n)} className={n === net ? `net-on net-${n}` : ""}>
          {NET_INFO[n].label}
        </button>
      ))}
    </div>
  );
}
