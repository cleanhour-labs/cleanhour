import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ensLink, hashscan } from "@/lib/config";
import type { HourState } from "@/lib/types";

/** The hour square: the one mark for an hour's state, the same in the grid, rows, sheet and trace. */
export function Square({ state, size = 12 }: { state: HourState; size?: number }) {
  return <span className={`cell cell-${state} shrink-0`} style={{ width: size, height: size, borderRadius: Math.max(3, Math.round(size / 4)) }} aria-hidden="true" />;
}

export function PlantTag({ simulated }: { simulated: boolean }) {
  return <span className={`text-[12px] ${simulated ? "text-muted" : "text-green"}`}>{simulated ? "simulated" : "real meter"}</span>;
}

export function ButtonLink({ href, children, variant = "ink" }: { href: string; children: React.ReactNode; variant?: "ink" | "quiet" }) {
  const cls = variant === "ink" ? "bg-ink text-paper hover:bg-night" : "border line bg-surface text-ink hover:bg-paper";
  return (
    <Link href={href} className={`inline-flex h-9 items-center rounded-[8px] px-4 text-[14px] font-medium transition-[background-color,transform] active:scale-[0.98] ${cls}`}>
      {children}
    </Link>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-[13px] text-ink-2 underline decoration-ink/20 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink/50">
      {children}
    </Link>
  );
}

export function PageTitle({ title, sub, right }: { title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[28px] leading-9 font-medium tracking-[-0.02em] md:text-[32px] md:leading-10">{title}</h1>
        {sub ? <p className="mt-1 text-[14px] text-ink-2">{sub}</p> : null}
      </div>
      {right}
    </div>
  );
}

export function Panel({ title, action, children, className = "" }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel p-5 md:p-6 ${className}`}>
      {title ? (
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="panel-title">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export interface Figure {
  k: string;
  v: string;
  unit?: string;
  s?: string;
  tone?: "coral";
}

/** A row of plain figures: label, number, what it compares to. Hairlines between, no decoration. */
export function Figures({ items }: { items: Figure[] }) {
  const cols = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" }[items.length] ?? "lg:grid-cols-4";
  return (
    <dl className={`panel grid grid-cols-2 ${cols}`}>
      {items.map((f, i) => (
        <div key={f.k} className={`line p-5 ${i % 2 ? "border-l" : ""} ${i > 1 ? "border-t lg:border-t-0" : ""} ${i > 0 ? "lg:border-l" : ""}`}>
          <dt className="text-[13px] text-ink-2">{f.k}</dt>
          <dd className={`fig mt-2 text-[28px] leading-8 font-medium ${f.tone === "coral" ? "text-coral-text" : ""}`}>
            {f.v}
            {f.unit ? <span className="ml-1 text-[14px] font-normal text-muted">{f.unit}</span> : null}
          </dd>
          {f.s ? <dd className="mt-1 text-[13px] text-muted">{f.s}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** Quiet filter tabs for a list. */
export function Filters({ items, label }: { items: { href: string; label: string; count?: number; on: boolean }[]; label: string }) {
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap gap-1">
      {items.map((x) => (
        <Link
          key={x.href}
          href={x.href}
          aria-current={x.on ? "page" : undefined}
          className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[14px] transition-colors ${x.on ? "bg-surface font-medium text-ink shadow-[0_0_0_1px_rgb(21_22_26/0.08)]" : "text-ink-2 hover:text-ink"}`}
        >
          {x.label}
          {x.count !== undefined ? <span className="num text-[12px] text-muted">{x.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

type IdKind = keyof typeof hashscan;

/**
 * A ledger id. Live ids open HashScan; sample ids are plain text, because a link would point at
 * something that never happened.
 */
/** An agent's ENS name, linked to its records in the ENS app. */
export function EnsName({ name }: { name: string }) {
  return (
    <a href={ensLink(name)} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-0.5 text-[12px] text-ink underline decoration-ink/20 underline-offset-2 hover:decoration-ink/50">
      {name}
      <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
    </a>
  );
}

export function LedgerId({ id, kind, serial, live }: { id: string; kind: IdKind; serial?: number; live: boolean }) {
  const text = serial !== undefined ? `${id} #${serial}` : id;
  if (!live) return <span className="num text-[12px] text-muted">{text}</span>;
  const href = kind === "token" ? hashscan.token(id, serial) : hashscan[kind](id);
  return (
    <a href={href} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-0.5 text-[12px] text-ink underline decoration-ink/20 underline-offset-2 hover:decoration-ink/50">
      {text}
      <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
    </a>
  );
}
