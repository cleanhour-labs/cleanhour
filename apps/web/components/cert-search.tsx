"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";

/** Filters the list as you type (serial or plant). Enter on an exact serial opens that certificate. */
export function CertSearch({ serials }: { serials: number[] }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const push = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value.trim()) next.set("q", value.trim());
    else next.delete("q");
    next.delete("page");
    start(() => router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false }));
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <form
      role="search"
      className="relative w-full sm:w-[300px]"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(q.trim().replace(/^#/, ""));
        if (Number.isInteger(n) && serials.includes(n)) router.push(`/certificates/${n}`);
        else push(q);
      }}
    >
      <Search size={15} strokeWidth={1.6} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          clearTimeout(timer.current);
          const v = e.target.value;
          timer.current = setTimeout(() => push(v), 180);
        }}
        inputMode="search"
        placeholder="Serial or plant, Enter to open"
        aria-label="Find a certificate by serial or plant"
        className={`h-10 w-full rounded-[10px] border line bg-surface pr-9 pl-9 text-[14px] text-ink outline-none transition-shadow placeholder:text-muted focus:ring-2 focus:ring-green/40 ${pending ? "opacity-80" : ""}`}
      />
      {q ? (
        <button
          type="button"
          aria-label="Clear"
          onClick={() => {
            setQ("");
            push("");
          }}
          className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-[6px] text-muted hover:bg-sunk hover:text-ink"
        >
          <X size={14} strokeWidth={1.6} aria-hidden="true" />
        </button>
      ) : null}
    </form>
  );
}
