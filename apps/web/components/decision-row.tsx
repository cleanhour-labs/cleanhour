import Link from "next/link";
import type { Hour } from "@/lib/types";
import { hh } from "@/lib/time";
import { kwh, price } from "@/lib/view";
import { Square } from "./ui";

export function decisionTitle(h: Hour): string {
  const d = h.decision;
  if (d.kind === "buy") return d.partial ? "Partly covered" : d.approved ? "Bought, signed" : "Bought";
  if (d.kind === "waiting") return "Awaiting signature";
  if (d.kind === "dirty") return d.overBudget ? "Over budget" : d.refusedPriceUSD !== undefined ? "Not signed" : "Not covered";
  return "Not decided";
}

/** The facts of a decision in a few words. The agent's own reason stays in the hour sheet. */
export function decisionLine(h: Hour): string {
  const d = h.decision;
  if (d.kind === "buy" || d.kind === "waiting") return `${d.plant} · ${kwh(d.kWh)} kWh`;
  if (d.kind === "dirty" && d.refusedPriceUSD !== undefined) return `asked ${price(d.refusedPriceUSD)} USD`;
  return "";
}

export function DecisionRow({ h }: { h: Hour }) {
  const d = h.decision;
  const amount = d.kind === "buy" || d.kind === "waiting" ? price(d.priceUSD) : "";
  const line = decisionLine(h);
  return (
    <li className="border-t line first:border-t-0">
      <Link href={`/hours?h=${h.id}`} scroll={false} className="-mx-2 grid h-11 grid-cols-[44px_16px_1fr_auto] items-center gap-2 rounded-[8px] px-2 transition-colors hover:bg-paper">
        <span className="num text-[12px] text-muted">{hh(h.lagos)}:00</span>
        <Square state={h.state} />
        <span className="min-w-0 truncate text-[14px]">
          {decisionTitle(h)}
          {line ? <span className="text-ink-2"> · {line}</span> : null}
        </span>
        <span className="num text-right text-[12px] text-ink-2">{amount}</span>
      </Link>
    </li>
  );
}
