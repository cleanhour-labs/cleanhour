"use client";
// Re-reads the page's live data every minute while the tab is visible, and says how old it is.
// `at` is the server render time, so each refresh brings a new value and the clock starts again.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

const EVERY = 60_000;

function ago(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${Math.floor(s / 10) * 10} s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}

// Don't pull the page from under someone typing, or with a wallet or sheet open.
function busy() {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  return !!document.querySelector('[role="dialog"], [aria-modal="true"], [aria-busy="true"]');
}

export function AutoRefresh({ at }: { at: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [now, setNow] = useState(() => Date.parse(at));
  const last = useRef(Date.parse(at));

  useEffect(() => {
    last.current = Date.parse(at);
    setNow(Date.now());
  }, [at]);

  useEffect(() => {
    const refresh = () => start(() => router.refresh());
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
      if (Date.now() - last.current >= EVERY && !busy()) {
        last.current = Date.now(); // no double fire while the refresh is in flight
        refresh();
      }
    };
    const id = setInterval(tick, 5_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router]);

  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-muted" aria-live="off">
      <span suppressHydrationWarning className={pending ? "opacity-60" : undefined}>
        Updated {ago(now - Date.parse(at))}
      </span>
      <button
        type="button"
        onClick={() => {
          last.current = Date.now();
          start(() => router.refresh());
        }}
        disabled={pending}
        className="underline decoration-ink/20 underline-offset-2 transition-colors hover:text-ink hover:decoration-ink/50 disabled:opacity-50"
      >
        Refresh
      </button>
    </span>
  );
}
