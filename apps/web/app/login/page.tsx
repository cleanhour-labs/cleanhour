import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, privyAppId, safeNext, verifyPrivyToken } from "@/lib/auth";
import { Mark } from "@/components/mark";
import { LoginPanel, type AuthMode } from "@/components/login-panel";

export const metadata = { title: "Sign in" };

// One illustrative day (Figma "Sign in · desktop" 94:3542): night dirty, daylight own roof, evening bought.
const DAY = Array.from({ length: 24 }, (_, h) => (h >= 7 && h <= 16 ? "own" : h >= 17 && h <= 20 ? "bought" : "dirty"));
const CELL: Record<string, string> = { own: "bg-leaf", bought: "bg-leaf/45", dirty: "bg-[#f3a58d]/90" };
const FACTS = ["Every hour checked against a meter", "Certificates issued on Hedera", "Agents buy within the cap you set"];

function DayStrip({ big }: { big?: boolean }) {
  return (
    <div className={big ? "grid grid-cols-12 gap-1.5" : "grid grid-cols-24 gap-0.5"} aria-hidden="true">
      {DAY.map((s, h) => (
        <span key={h} className={`${big ? "h-7 rounded-[5px]" : "h-5 rounded-[3px]"} ${CELL[s]}`} />
      ))}
    </div>
  );
}

/** Sign in and Create account share one page; ?mode=signup opens the second. On phones the brand panel becomes a strip. */
export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : undefined);
  const signout = sp.signout === "1";
  const mode: AuthMode = sp.mode === "signup" ? "signup" : "signin";
  // Already signed in: skip the page and Privy's start-up, go straight on.
  const appId = privyAppId();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!signout && appId && token && (await verifyPrivyToken(token, appId))) redirect(next);
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <header className="mx-auto flex h-16 w-full max-w-[1000px] items-center px-5 md:h-20 md:px-0">
        <Link href="/" className="flex items-center gap-3" aria-label="Cleanhour, home">
          <Mark size={28} />
          <span className="text-[16px] font-medium">Cleanhour</span>
        </Link>
      </header>
      <main className="flex flex-1 justify-center px-5 pt-2 pb-10 md:items-center md:px-6 md:pb-16">
        <div className="enter w-full max-w-[1000px] md:grid md:grid-cols-[440px_minmax(0,1fr)] md:overflow-hidden md:rounded-[var(--radius-window)] md:border md:line md:bg-surface">
          <section aria-hidden="true" className="hidden flex-col justify-between gap-10 bg-[#15161a] p-11 text-[#f6f5f1] md:flex">
            <div className="grid gap-4">
              <p className="text-[13px] text-[#f6f5f1]/60">Cleanhour</p>
              <p className="text-[32px] leading-[38px] font-medium tracking-[-0.012em]">
                Clean power, proven
                <br />
                hour by hour.
              </p>
            </div>
            <div className="grid gap-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#f6f5f1]/55">One day, Lagos</span>
                <span className="num text-[#f6f5f1]/75">14 of 24 clean</span>
              </div>
              <DayStrip big />
              <div className="flex gap-4 text-[12px] text-[#f6f5f1]/60">
                {[
                  ["bg-leaf", "Own roof"],
                  ["bg-leaf/45", "Bought"],
                  ["bg-[#f3a58d]/90", "Dirty"],
                ].map(([c, l]) => (
                  <span key={l} className="flex items-center gap-1.5">
                    <span className={`size-2 rounded-[2px] ${c}`} />
                    {l}
                  </span>
                ))}
              </div>
            </div>
            <ul className="grid gap-2.5 border-t border-[#f6f5f1]/12 pt-5">
              {FACTS.map((f) => (
                <li key={f} className="flex items-center gap-2.5 text-[14px] text-[#f6f5f1]/80">
                  <span className="size-1.5 rounded-full bg-leaf" />
                  {f}
                </li>
              ))}
            </ul>
          </section>
          <section className="grid gap-6 md:place-items-center md:px-15 md:py-13">
            <div className="md:hidden">
              <DayStrip />
            </div>
            <div className="w-full max-w-[440px]">
              <LoginPanel appId={appId} next={next} signout={signout} mode={mode} />
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
