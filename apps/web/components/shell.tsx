import Link from "next/link";
import { getData } from "@/lib/data";
import { privyAppId } from "@/lib/auth";
import { SIMULATED_NOTE } from "@/lib/config";
import { Mark } from "./mark";
import { AccountMenu } from "./account-menu";
import { Dock, SideNav } from "./nav";
import { NetToggle } from "./net-toggle";
import { SourcePill } from "./source-pill";
import { ThemeToggle } from "./theme-toggle";
import { EnsName } from "./ui";
import { NET_INFO } from "@/lib/network";

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/app" className="flex items-center gap-2.5" aria-label="Cleanhour, overview">
      <Mark size={28} />
      <span className={`text-[16px] font-medium ${compact ? "hidden sm:inline" : ""}`}>Cleanhour</span>
    </Link>
  );
}

/**
 * The product frame: a paper window on the sunk page. On desktop a sidebar holds the areas, grouped by job, with
 * the network switch, theme and the signed-in wallet at its foot. Phones get a slim header and the bottom dock.
 */
export async function Shell({ children }: { children: React.ReactNode }) {
  const data = await getData();
  const waiting = data.days.flatMap((d) => d.hours).filter((h) => h.state === "waiting").length;
  const signIn = privyAppId() !== null;
  const net = data.network ?? "testnet";
  const account = {
    mirror: NET_INFO[net].mirror,
    explorer: NET_INFO[net].explorer,
    netLabel: NET_INFO[net].label,
    usdToken: data.ids?.usdToken ?? null,
    usdLabel: net === "mainnet" ? "USDC" : "test USD",
  };
  return (
    <>
      <div className="mx-auto max-w-[1440px] md:p-4 lg:p-6">
        <div className="min-h-dvh bg-paper md:min-h-0 md:rounded-[var(--radius-window)] md:border md:border-ink/[0.06] lg:grid lg:min-h-[calc(100dvh-3rem)] lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="hidden border-r line bg-sunk/50 lg:block lg:rounded-l-[var(--radius-window)]">
            <div className="sticky top-6 flex h-[calc(100dvh-3rem)] flex-col px-4 pt-5 pb-4">
              <div className="px-2.5 pb-6">
                <Brand />
              </div>
              <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
                <SideNav waiting={waiting} />
              </div>
              <div className="grid gap-2.5 pt-4">
                {data.source === "sample" ? (
                  <span className="px-2.5">
                    <SourcePill source={data.source} />
                  </span>
                ) : null}
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <NetToggle net={net} wide />
                  </div>
                  <ThemeToggle />
                </div>
                {signIn ? <AccountMenu {...account} place="side" /> : null}
              </div>
            </div>
          </aside>
          <div className="flex min-w-0 flex-col">
            <header className="flex items-center gap-3 border-b line px-4 py-3 md:px-6 lg:hidden">
              <Brand compact />
              <span className="ml-auto flex items-center gap-2.5">
                <NetToggle net={net} />
                <ThemeToggle />
                {signIn ? <AccountMenu {...account} place="bar" /> : null}
              </span>
            </header>
            <main className="flex-1 px-4 pt-6 pb-12 md:px-6 lg:px-10 lg:pt-8">{children}</main>
            <footer className="border-t line px-4 py-5 pb-24 text-[12px] leading-5 text-muted md:px-6 lg:px-10 lg:pb-5">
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
      </div>
      <Dock waiting={waiting} />
    </>
  );
}
