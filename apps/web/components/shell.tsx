import Link from "next/link";
import { getData } from "@/lib/data";
import { privyAppId } from "@/lib/auth";
import { SIMULATED_NOTE } from "@/lib/config";
import { Mark } from "./mark";
import { Dock, Tabs } from "./nav";
import { NetToggle } from "./net-toggle";
import { SourcePill } from "./source-pill";
import { ThemeToggle } from "./theme-toggle";
import { EnsName } from "./ui";
import { WalletChip } from "./wallet-chip";
import { NET_INFO } from "@/lib/network";

/** The product frame: a paper window on the sunk page, one quiet tab row, the source on the right. */
export async function Shell({ children }: { children: React.ReactNode }) {
  const data = await getData();
  const waiting = data.days.flatMap((d) => d.hours).filter((h) => h.state === "waiting").length;
  const signIn = privyAppId() !== null;
  return (
    <>
      <div className="mx-auto max-w-[1440px] md:p-4 lg:p-6">
        <div className="min-h-dvh bg-paper md:min-h-0 md:rounded-[var(--radius-window)] md:border md:border-ink/[0.06]">
          <header className="flex items-center gap-6 border-b line px-4 py-3 md:px-6 lg:px-8">
            <Link href="/app" className="flex items-center gap-2.5" aria-label="Cleanhour, overview">
              <Mark size={28} />
              <span className="text-[16px] font-medium">Cleanhour</span>
            </Link>
            <Tabs waiting={waiting} />
            <span className="ml-auto flex items-center gap-3 md:gap-5">
              <span className="hidden md:contents">
                <SourcePill source={data.source} />
              </span>
              <NetToggle net={data.network ?? "testnet"} />
              <ThemeToggle />
              {signIn ? (
                <WalletChip
                  mirror={NET_INFO[data.network ?? "testnet"].mirror}
                  usdToken={data.ids?.usdToken ?? null}
                  usdLabel={(data.network ?? "testnet") === "mainnet" ? "USDC" : "test USD"}
                />
              ) : null}
              {signIn ? (
                <Link href="/login?signout=1" className="text-[13px] text-ink-2 transition-colors hover:text-ink">
                  Sign out
                </Link>
              ) : null}
            </span>
          </header>
          <main className="px-4 pt-6 pb-12 md:px-6 lg:px-8 lg:pt-8">{children}</main>
          <footer className="border-t line px-4 py-5 pb-24 text-[12px] leading-5 text-muted md:px-6 lg:px-8 lg:pb-5">
            {data.notice ? <span className="mb-1 block text-coral-text">{data.notice}</span> : null}
            {data.source === "sample" ? (
              "Sample data from invented weather. "
            ) : data.ids?.ens ? (
              <>
                Read from Hedera {data.source}, ids from <EnsName name={data.ids.ens.root} />.{" "}
              </>
            ) : (
              `Read from Hedera ${data.source}. `
            )}
            {data.source === "mainnet" ? "Mainnet moves real USDC in small, capped amounts. " : null}
            {SIMULATED_NOTE}{" "}
            <Link href="/docs" className="underline decoration-ink/20 underline-offset-2 hover:text-ink">
              Connect a meter
            </Link>
          </footer>
        </div>
      </div>
      <Dock waiting={waiting} />
    </>
  );
}
