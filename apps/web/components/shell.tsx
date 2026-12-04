import Link from "next/link";
import { getData } from "@/lib/data";
import { privyAppId } from "@/lib/auth";
import { SIMULATED_NOTE } from "@/lib/config";
import { Mark } from "./mark";
import { Dock, Tabs } from "./nav";

/** The product frame: a paper window on the sunk page, pill tabs, ink dock. */
export async function Shell({ children }: { children: React.ReactNode }) {
  const data = await getData();
  const waiting = data.days.flatMap((d) => d.hours).filter((h) => h.state === "waiting").length;
  const signIn = privyAppId() !== null;
  return (
    <>
      <div className="relative mx-auto max-w-[1440px] md:p-4 lg:p-6">
        <div className="min-h-dvh bg-paper md:min-h-0 md:rounded-[28px] md:border md:border-white md:shadow-[0_24px_60px_rgb(21_22_26/0.08)] lg:rounded-[var(--radius-window)]">
          <header className="flex flex-wrap items-center gap-4 px-4 pt-4 md:px-7 md:pt-6 lg:px-10 lg:pt-8">
            <Link href="/" className="flex items-center gap-3" aria-label="Cleanhour, home">
              <Mark size={36} />
              <span className="leading-tight">
                <span className="block font-display text-[20px] font-semibold">Cleanhour</span>
                <span className="num block text-[11px] text-muted">dc-lagos buyer</span>
              </span>
            </Link>
            <div className="order-3 w-full md:order-none md:ml-auto md:w-auto lg:mx-auto">
              <Tabs waiting={waiting} />
            </div>
            <span className="ml-auto flex items-center gap-3 md:ml-0">
              {signIn ? (
                <Link href="/login?signout=1" className="text-[13px] text-ink-2 transition-colors hover:text-ink">
                  Sign out
                </Link>
              ) : null}
              <span className="grid size-9 place-items-center rounded-full border line bg-green-wash text-[13px] font-semibold text-green" title="Lagos data centre buyer">
                DC
              </span>
            </span>
          </header>
          <main className="px-4 pt-6 pb-12 md:px-7 lg:px-10 lg:pt-8">{children}</main>
          <footer className="px-4 pb-32 text-[13px] leading-5 text-muted md:px-7 lg:px-10">
            {data.notice ? <span className="mb-2 block text-coral-text">{data.notice}</span> : null}
            {data.source === "sample"
              ? "Sample data. Every figure here is built by the agents' own rules from invented weather, so nothing on this screen happened on Hedera. "
              : "Read from Hedera testnet mirror nodes. "}
            {SIMULATED_NOTE} Certificates are demo attestations, not accredited registry certificates.
          </footer>
        </div>
      </div>
      <Dock waiting={waiting} source={data.source} />
    </>
  );
}
