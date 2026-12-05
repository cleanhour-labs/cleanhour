"use client";
// A plant name inside a clickable row: hover (or focus) shows a short summary of the plant, a click opens the plant's
// own page instead of the row's target. A real link can't sit inside the row's link, so this one navigates itself.
import { useRouter } from "next/navigation";
import { ArrowUpRight } from "lucide-react";

export interface PlantSummary {
  name: string;
  href: string;
  tech: string;
  capacityKw: number;
  place: string;
  label: string; // "real meter", "simulated", "vendor-verified"...
  note?: string;
}

export function PlantCell({ p, children }: { p: PlantSummary; children: React.ReactNode }) {
  const router = useRouter();
  const go = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    router.push(p.href);
  };
  return (
    <span
      role="link"
      tabIndex={0}
      onClick={go}
      onKeyDown={(e) => (e.key === "Enter" ? go(e) : undefined)}
      className="group/plant relative inline-flex cursor-pointer items-center gap-1 underline decoration-ink/15 underline-offset-4 hover:decoration-ink/60 focus-visible:outline-none focus-visible:decoration-ink"
    >
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute top-full left-0 z-30 mt-2 hidden w-64 rounded-[12px] border line bg-surface p-3 text-left text-[12px] leading-5 text-ink-2 no-underline shadow-[0_12px_32px_-12px_rgba(0,0,0,0.35)] group-hover/plant:block group-focus-visible/plant:block"
      >
        <span className="flex items-center justify-between text-[13px] text-ink">
          {p.name} <ArrowUpRight size={13} />
        </span>
        <span className="mt-1 block">
          {p.capacityKw.toLocaleString("en-US")} kW {p.tech}, {p.place}
        </span>
        <span className="block text-muted">{p.label}</span>
        {p.note ? <span className="mt-1 block text-muted">{p.note}</span> : null}
        <span className="mt-1.5 block text-[11px] text-muted">Click to open the plant</span>
      </span>
    </span>
  );
}
