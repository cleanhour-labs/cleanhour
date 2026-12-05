import Link from "next/link";
import { Mark } from "@/components/mark";

export const metadata = { title: "Privacy" };

const REPO = "https://github.com/cleanhour-labs/cleanhour";

const SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: "Signing in",
    body: (
      <>
        Sign-in is run by Privy. If you use email, Privy receives your email address. If you use Google, Google shares
        your name, email address and profile picture with Privy, and nothing else: Cleanhour asks only for the basic
        openid, email and profile scopes, and never reads your Gmail, Drive or contacts. Privy also creates a wallet for
        you. Its key is held by Privy, not by Cleanhour.
      </>
    ),
  },
  {
    title: "What Cleanhour keeps",
    body: (
      <>
        A session cookie holding the sign-in token Privy issued, so the app knows you are signed in. It expires with the
        token and is deleted when you sign out. A few small settings in your browser: the network you picked, light or
        dark theme, and whether the sidebar is open. When you set up a buyer or seller agent, our sign-up service stores
        that agent&apos;s settings with your Privy user id and wallet address.
      </>
    ),
  },
  {
    title: "What is public",
    body: (
      <>
        Cleanhour runs on Hedera. Meter readings, offers, purchases, certificates and agent decisions are written to
        public Hedera topics and tokens, where anyone can read them and nothing can be deleted. Your wallet address and
        Hedera account appear there when your agent acts. Your name and email address are never written on-chain.
      </>
    ),
  },
  {
    title: "Who else handles data",
    body: (
      <>
        Privy (sign-in and wallets), Google (if you sign in with Google), Vercel (hosting, which keeps standard request
        logs) and the public Hedera mirror nodes your browser reads balances from. Cleanhour does not sell your data, does
        not run ads, and has no analytics trackers.
      </>
    ),
  },
  {
    title: "Your choices",
    body: (
      <>
        You can sign out at any time, which deletes the session cookie. To have your account and agent settings removed,
        open an issue on{" "}
        <a href={`${REPO}/issues`} className="underline underline-offset-2 hover:text-ink">
          GitHub
        </a>{" "}
        and we will reply with how to confirm it is you. Records already on Hedera cannot be removed by anyone.
      </>
    ),
  },
];

export default function Privacy() {
  return (
    <div className="min-h-dvh bg-paper">
      <header className="mx-auto flex h-16 w-full max-w-[720px] items-center px-5 md:h-20">
        <Link href="/" className="flex items-center gap-3" aria-label="Cleanhour, home">
          <Mark size={28} />
          <span className="text-[16px] font-medium">Cleanhour</span>
        </Link>
      </header>
      <main className="mx-auto w-full max-w-[720px] px-5 pt-6 pb-20">
        <h1 className="text-[32px] leading-[38px] font-medium tracking-[-0.012em]">Privacy</h1>
        <p className="mt-3 text-[14px] text-muted">Last updated 5 December 2026</p>
        <p className="mt-8 text-[16px] leading-7 text-ink-2">
          Cleanhour proves, hour by hour, that electricity came from clean sources. This page says what we collect to do
          that, and what we don&apos;t.
        </p>
        <div className="mt-10 grid gap-9">
          {SECTIONS.map((s) => (
            <section key={s.title}>
              <h2 className="text-[18px] font-medium">{s.title}</h2>
              <p className="mt-2 text-[16px] leading-7 text-ink-2">{s.body}</p>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
