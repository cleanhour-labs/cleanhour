import Link from "next/link";
import { cookies } from "next/headers";
import { getData } from "@/lib/data";
import { privyAppId } from "@/lib/auth";
import { SIMULATED_NOTE } from "@/lib/config";
import { Mark } from "./mark";
import { AccountMenu } from "./account-menu";
import { Dock, SideNav } from "./nav";
import { NetToggle } from "./net-toggle";
import { SideFrame, SideToggle } from "./side-frame";
import { SourcePill } from "./source-pill";
import { ThemeToggle } from "./theme-toggle";
import { EnsName } from "./ui";
import { NET_INFO } from "@/lib/network";
import { SIDE_COOKIE } from "@/lib/side";

function Brand({ compact = false, rail = false }: { compact?: boolean; rail?: boolean }) {
  return (
    <Link href="/app" className="flex items-center gap-2.5" aria-label="Cleanhour, overview">
      <Mark size={28} />
      <span className={`text-[16px] font-medium ${compact ? "hidden sm:inline" : ""} ${rail ? "group-data-[side=closed]/side:hidden" : ""}`}>Cleanhour</span>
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
  const closed = (await cookies()).get(SIDE_COOKIE)?.value === "closed";
  const net = data.network ?? "testnet";
  const account = {
    mirror: NET_INFO[net].mirror,
    explorer: NET_INFO[net].explorer,
    net,
    netLabel: NET_INFO[net].label,
    usdToken: data.ids?.usdToken ?? null,
    usdLabel: net === "mainnet" ? "USDC" : "test USD",
    // A wallet that has no account here may be the visitor's account on the other network (HashPack signs in with
    // whichever account is active in it): the menu checks there too and offers the switch.
    other: { net: (net === "mainnet" ? "testnet" : "mainnet") as "testnet" | "mainnet", mirror: NET_INFO[net === "mainnet" ? "testnet" : "mainnet"].mirror, label: NET_INFO[net === "mainnet" ? "testnet" : "mainnet"].label },
  };
  return (
    <>
      <div className="mx-auto max-w-[1440px] md:p-4 lg:p-6">
        <SideFrame closed={closed}>
          <aside id="sidebar" className="hidden min-w-0 border-r line bg-sunk/50 lg:block lg:rounded-l-[var(--radius-window)]">
            {/* z-20: sticky makes its own layer, so the account menu must sit above the content column's swatches. */}
            <div className="sticky top-6 z-20 flex h-[calc(100dvh-3rem)] flex-col px-4 pt-5 pb-4 group-data-[side=closed]/side:px-3">
              <div className="flex items-center justify-between gap-2 pb-6 pl-2.5 group-data-[side=closed]/side:flex-col group-data-[side=closed]/side:gap-4 group-data-[side=closed]/side:pl-0">
                <Brand rail />
                <SideToggle />
              </div>
              <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
                <SideNav waiting={waiting} />
              </div>
              <div className="grid gap-2.5 pt-4">
                {data.source === "sample" ? (
                  <span className="px-2.5 group-data-[side=closed]/side:hidden">
                    <SourcePill source={data.source} />
                  </span>
                ) : null}
                <div className="flex items-center gap-2 group-data-[side=closed]/side:justify-center">
                  <div className="min-w-0 flex-1 group-data-[side=closed]/side:hidden">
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
        </SideFrame>
      </div>
      <Dock waiting={waiting} />
    </>
  );
}
