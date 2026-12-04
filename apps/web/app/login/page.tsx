import Link from "next/link";
import { privyAppId, safeNext } from "@/lib/auth";
import { Mark } from "@/components/mark";
import { LoginPanel } from "@/components/login-panel";

export const metadata = { title: "Sign in" };

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : undefined);
  const signout = sp.signout === "1";
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <header className="mx-auto flex h-20 w-full max-w-[1200px] items-center px-6 md:px-8">
        <Link href="/" className="flex items-center gap-3" aria-label="Cleanhour, home">
          <Mark size={32} />
          <span className="text-[18px] font-medium">Cleanhour</span>
        </Link>
      </header>
      <main className="flex flex-1 items-center justify-center px-6 pb-20">
        <div className="enter w-full max-w-[400px] rounded-[var(--radius-panel)] border line bg-surface p-8 shadow-[0_8px_24px_rgb(21_22_26/0.06)]">
          <LoginPanel appId={privyAppId()} next={next} signout={signout} />
        </div>
      </main>
      <footer className="px-6 pb-6 text-center text-[13px] text-muted">The app only reads public Hedera data. A large buy is signed from the operator console, never here.</footer>
    </div>
  );
}
