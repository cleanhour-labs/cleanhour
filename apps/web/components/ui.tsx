import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { hashscan } from "@/lib/config";

type Tone = "ink" | "surface" | "sunk" | "well";
const TONE: Record<Tone, string> = {
  ink: "bg-ink text-paper",
  surface: "bg-surface text-ink border line",
  sunk: "bg-sunk text-ink",
  well: "bg-well-2 text-ink",
};

export function Tile({ tone, label, figure, unit, chip, href, linkText, children }: {
  tone: Tone;
  label: string;
  figure: string;
  unit?: string;
  chip?: React.ReactNode;
  href: string;
  linkText: string;
  children?: React.ReactNode;
}) {
  const onInk = tone === "ink";
  return (
    <section className={`flex min-h-[188px] flex-col rounded-[var(--radius-panel)] p-5 ${TONE[tone]}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className={`text-[14px] font-medium ${onInk ? "text-paper/70" : "text-ink-2"}`}>{label}</h3>
          <p className="mt-2 flex items-baseline gap-1.5">
            <span className="font-display text-[32px] leading-none font-semibold tracking-tight lg:text-[42px]">{figure}</span>
            {unit ? <span className={`num text-[14px] ${onInk ? "text-paper/70" : "text-ink-2"}`}>{unit}</span> : null}
          </p>
          {chip ? <div className="mt-3">{chip}</div> : null}
        </div>
        {children}
      </div>
      <Link href={href} className={`mt-auto pt-4 text-[14px] font-medium underline underline-offset-4 ${onInk ? "decoration-paper/40" : "decoration-ink/30"}`}>
        {linkText}
      </Link>
    </section>
  );
}

export function Chip({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "green" | "coral" | "onInk" }) {
  const cls = {
    neutral: "bg-paper text-ink-2 border line",
    green: "bg-green-wash text-green",
    coral: "bg-coral-wash text-coral-text",
    onInk: "bg-paper/10 text-paper/80",
  }[tone];
  return <span className={`num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] ${cls}`}>{children}</span>;
}

export function PlantTag({ simulated }: { simulated: boolean }) {
  return simulated ? <Chip>Simulated</Chip> : <Chip tone="green">Real</Chip>;
}

export function ButtonLink({ href, children, variant = "ink" }: { href: string; children: React.ReactNode; variant?: "ink" | "quiet" | "paper" }) {
  const cls = {
    ink: "bg-ink text-paper hover:bg-night",
    quiet: "bg-sunk text-ink hover:bg-well",
    paper: "bg-paper text-ink hover:bg-white",
  }[variant];
  return (
    <Link href={href} className={`inline-flex items-center gap-2 rounded-full py-1.5 pr-4 pl-1.5 text-[14px] font-medium transition-colors ${cls}`}>
      <span className={`grid size-7 place-items-center rounded-full ${variant === "ink" ? "bg-paper text-ink" : "bg-ink text-paper"}`}>
        <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
      </span>
      {children}
    </Link>
  );
}

export function PageTitle({ title, sub, right }: { title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 lg:mb-8">
      <div>
        <h1 className="font-display text-[40px] leading-[1.05] font-semibold tracking-tight md:text-[48px] lg:text-[60px]">{title}</h1>
        {sub ? <p className="mt-2 text-[14px] text-ink-2">{sub}</p> : null}
      </div>
      {right}
    </div>
  );
}

export function Panel({ title, action, children, className = "" }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel p-5 md:p-6 ${className}`}>
      {title ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="panel-title">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function QuietLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-[13px] text-ink-2 hover:text-ink">
      {children}
      <ArrowUpRight size={14} aria-hidden="true" />
    </Link>
  );
}

type IdKind = keyof typeof hashscan;

/**
 * A ledger id. Live ids open HashScan; sample ids are plain text, because a link would point at
 * something that never happened.
 */
export function LedgerId({ id, kind, serial, live }: { id: string; kind: IdKind; serial?: number; live: boolean }) {
  const text = serial !== undefined ? `${id} #${serial}` : id;
  if (!live) return <span className="num text-[12px] text-muted" title="Sample id, not on Hedera">{text}</span>;
  const href = kind === "token" ? hashscan.token(id, serial) : hashscan[kind](id);
  return (
    <a href={href} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-1 text-[12px] text-ink underline decoration-ink/30 underline-offset-2">
      {text}
      <ArrowUpRight size={12} aria-hidden="true" />
    </a>
  );
}
