"use client";
// Sign in / Create account, drawn by us (Figma page "06 Desktop v2", frames 94:3542, 94:3647, 94:3769) and driven by
// Privy's headless hooks: email code, Google, or a wallet. Sign in passes disableSignup, so it refuses unknown
// accounts; only Create account makes one. Everyone also gets a Privy wallet: its key approves their agent's large
// buys (it signs the raw Hedera transaction hash, which an outside wallet cannot).
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Wallet } from "lucide-react";
import { PrivyProvider, useLogin, useLoginWithEmail, useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";

export type AuthMode = "signin" | "signup";

const COPY = {
  signin: { title: "Welcome back", sub: "Sign in to see your hours, plants and agents.", email: "Continue with email", google: "Continue with Google", wallet: "Continue with a wallet" },
  signup: { title: "Create your account", sub: "Free on testnet. Takes about a minute.", email: "Create account", google: "Sign up with Google", wallet: "Sign up with a wallet" },
} as const;

const GETS = ["A Cleanhour wallet that approves your agent's large buys", "A Hedera account once the wallet is funded", "A buyer agent you set up next, within your own cap"];

const loginHref = (m: AuthMode, next: string) => {
  const q = new URLSearchParams();
  if (m === "signup") q.set("mode", "signup");
  if (next !== "/app") q.set("next", next);
  const s = q.toString();
  return s ? `/login?${s}` : "/login";
};

const primary =
  "inline-flex h-12 w-full items-center justify-center rounded-[10px] bg-ink text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98] disabled:cursor-default disabled:opacity-60";
const secondary =
  "inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-[10px] border line bg-surface text-[15px] font-medium text-ink transition-[border-color,transform] hover:border-ink/20 active:scale-[0.98] disabled:cursor-default disabled:opacity-60";

function Tabs({ mode, next }: { mode: AuthMode; next: string }) {
  const tab = (m: AuthMode, label: string) => (
    <Link
      href={loginHref(m, next)}
      replace
      aria-current={mode === m ? "page" : undefined}
      className={`flex h-9 flex-1 items-center justify-center rounded-[8px] text-[14px] transition-colors ${mode === m ? "bg-surface font-medium text-ink shadow-[0_1px_2px_rgb(21_22_26/0.08)]" : "text-ink-2 hover:text-ink"}`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Sign in or create an account" className="flex gap-1 rounded-[10px] bg-sunk p-1">
      {tab("signin", "Sign in")}
      {tab("signup", "Create account")}
    </nav>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <>
      <h1 className="text-[28px] leading-[34px] font-medium tracking-[-0.012em]">{title}</h1>
      <p className="mt-2 text-[15px] leading-[22px] text-ink-2">{sub}</p>
    </>
  );
}

function Switch({ mode, next }: { mode: AuthMode; next: string }) {
  return (
    <p className="mt-7 text-[14px] text-muted">
      {mode === "signin" ? "New to Cleanhour? " : "Already have an account? "}
      <Link href={loginHref(mode === "signin" ? "signup" : "signin", next)} replace className="font-medium text-ink underline underline-offset-2">
        {mode === "signin" ? "Create an account" : "Sign in"}
      </Link>
    </p>
  );
}

export function LoginPanel({ appId, next, signout, mode }: { appId: string | null; next: string; signout: boolean; mode: AuthMode }) {
  if (!appId) {
    return (
      <div>
        <Tabs mode={mode} next={next} />
        <div className="mt-8">
          <Heading title={COPY[mode].title} sub="Sign-in is off on this deployment." />
        </div>
        <Link href={next} className={`mt-7 ${primary}`}>
          Open the demo
        </Link>
      </div>
    );
  }
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["email", "google", "wallet"],
        appearance: { theme: "light", accentColor: "#15161a", landingHeader: "Connect a wallet", showWalletLoginFirst: true },
        embeddedWallets: { ethereum: { createOnLogin: "all-users" } },
      }}
    >
      <PrivyLogin next={next} signout={signout} mode={mode} />
    </PrivyProvider>
  );
}

/** Turns Privy's errors into one plain line; on Sign in, an unknown account points to Create account. */
function explain(e: unknown, mode: AuthMode): string {
  const m = e instanceof Error ? e.message : String(e ?? "");
  if (/cancel|closed|exited/i.test(m)) return "";
  if (mode === "signin" && /(not|no)[ _](allowed|exist|found)|sign[ _]?up|account/i.test(m)) return "No account for that yet. Create an account instead.";
  if (/code/i.test(m)) return "That code didn't work. Check it, or send a new one.";
  return mode === "signin" ? "Sign-in failed. Try again." : "Couldn't create the account. Try again.";
}

function PrivyLogin({ next, signout, mode }: { next: string; signout: boolean; mode: AuthMode }) {
  const { ready, authenticated, logout, getAccessToken } = usePrivy();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"start" | "code">("start");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [finishing, setFinishing] = useState(false);
  const [wait, setWait] = useState(0);
  const busy = useRef(false);
  const isNew = useRef(false);
  const disableSignup = mode === "signin";
  const onComplete = ({ isNewUser }: { isNewUser: boolean }) => {
    isNew.current = isNewUser;
  };
  const onError = (e: unknown) => setError(explain(e, mode));
  const mail = useLoginWithEmail({ onComplete, onError });
  const oauth = useLoginWithOAuth({ onComplete, onError });
  const { login } = useLogin({ onComplete, onError });
  const sending = mail.state.status === "sending-code";
  const checking = mail.state.status === "submitting-code";

  // Resend cooldown on the code step.
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // Signing out clears both our session cookie and Privy's own session.
  useEffect(() => {
    if (!signout || !ready || busy.current) return;
    busy.current = true;
    (async () => {
      await fetch("/api/session", { method: "DELETE" });
      if (authenticated) await logout();
      busy.current = false;
      router.replace("/login");
    })();
  }, [signout, ready, authenticated, logout, router]);

  // Once Privy says the person is signed in, the server checks the token and sets the session. A brand-new account
  // lands on Buyers to start its first agent, unless it came here from a specific page.
  useEffect(() => {
    if (signout || !ready || !authenticated || busy.current) return;
    busy.current = true;
    setFinishing(true);
    (async () => {
      const token = await getAccessToken();
      const res = token ? await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }) : null;
      if (res?.ok) router.replace(isNew.current && next === "/app" ? "/buyer" : next);
      else {
        busy.current = false;
        setFinishing(false);
        setError(mode === "signin" ? "Sign-in failed. Try again." : "Couldn't create the account. Try again.");
      }
    })();
  }, [signout, ready, authenticated, getAccessToken, next, router, mode]);

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError("");
    const to = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return setError("Enter a valid email address.");
    try {
      await mail.sendCode({ email: to, disableSignup });
      setCode("");
      setStep("code");
      setWait(30);
    } catch (err) {
      setError(explain(err, mode));
    }
  };

  const submitCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(code)) return setError("Enter the 6-digit code.");
    try {
      await mail.loginWithCode({ code });
    } catch (err) {
      setError(explain(err, mode));
    }
  };

  const off = !ready || signout || finishing;
  const err = error ? (
    <p role="alert" className="mt-3 text-[14px] leading-5 text-coral-text">
      {error}
      {error.startsWith("No account") ? (
        <>
          {" "}
          <Link href={loginHref("signup", next)} replace className="font-medium underline underline-offset-2">
            Create an account
          </Link>
        </>
      ) : null}
    </p>
  ) : null;

  if (signout || finishing) {
    return (
      <div aria-live="polite">
        <Heading title={signout ? "Signing out" : "Signing you in"} sub={signout ? "One moment." : "Opening Cleanhour."} />
      </div>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={submitCode} noValidate>
        <button type="button" onClick={() => (setStep("start"), setError(""))} className="flex items-center gap-1.5 text-[14px] text-ink-2 hover:text-ink">
          <ArrowLeft size={15} strokeWidth={1.6} aria-hidden="true" />
          Use another email
        </button>
        <div className="mt-7">
          <Heading title="Check your email" sub={`We sent a 6-digit code to ${email.trim()}. It expires in 10 minutes.`} />
        </div>
        <label htmlFor="code" className="sr-only">
          6-digit code
        </label>
        <input
          id="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          className="num mt-7 h-15 w-full rounded-[10px] border line bg-surface px-4 text-center text-[24px] tracking-[0.5em] text-ink outline-none focus:border-ink"
          placeholder="······"
        />
        <button type="submit" disabled={off || checking || code.length !== 6} className={`mt-6 ${primary}`}>
          {checking ? "Checking" : "Verify and continue"}
        </button>
        {err}
        <p className="mt-4 text-[14px] text-muted">
          {wait > 0 ? (
            `Resend code in 0:${String(wait).padStart(2, "0")}`
          ) : (
            <button type="button" onClick={() => void sendCode()} disabled={sending} className="font-medium text-ink underline underline-offset-2">
              {sending ? "Sending" : "Resend code"}
            </button>
          )}
        </p>
      </form>
    );
  }

  const c = COPY[mode];
  return (
    <div>
      <Tabs mode={mode} next={next} />
      <div className="mt-8">
        <Heading title={c.title} sub={c.sub} />
      </div>
      <form onSubmit={sendCode} noValidate className="mt-7">
        <label htmlFor="email" className="text-[13px] font-medium text-ink-2">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
          className="mt-2 h-12 w-full rounded-[10px] border line bg-surface px-3.5 text-[15px] text-ink outline-none placeholder:text-muted focus:border-ink"
        />
        <button type="submit" disabled={off || sending} className={`mt-3 ${primary}`}>
          {sending ? "Sending code" : c.email}
        </button>
      </form>
      {err}
      <div className="my-5 flex items-center gap-3 text-[13px] text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-ink/10" />
        or
        <span className="h-px flex-1 bg-ink/10" />
      </div>
      <div className="grid gap-2.5">
        <button
          type="button"
          disabled={off || oauth.state.status === "loading"}
          onClick={() => {
            setError("");
            oauth.initOAuth({ provider: "google", disableSignup }).catch((e: unknown) => setError(explain(e, mode)));
          }}
          className={secondary}
        >
          <GoogleIcon />
          {c.google}
        </button>
        <button
          type="button"
          disabled={off}
          onClick={() => {
            setError("");
            login({ loginMethods: ["wallet"], disableSignup });
          }}
          className={secondary}
        >
          <Wallet size={18} strokeWidth={1.6} aria-hidden="true" />
          {c.wallet}
        </button>
      </div>
      {mode === "signup" ? (
        <div className="mt-7 border-t line pt-5">
          <p className="text-[13px] font-medium text-ink-2">What you get</p>
          <ol className="mt-3 grid gap-3">
            {GETS.map((s, i) => (
              <li key={s} className="flex items-start gap-3 text-[14px] leading-[22px] text-ink-2">
                <span className="num grid size-[22px] shrink-0 place-items-center rounded-full bg-green-wash text-[11px] text-green">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <Switch mode={mode} next={next} />
      {mode === "signup" ? <p className="mt-3 text-[12px] leading-[18px] text-muted">Testnet moves no real money.</p> : null}
    </div>
  );
}
