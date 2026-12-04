import Link from "next/link";
import type { Hour } from "@/lib/types";
import { hh } from "@/lib/time";
import { kwh, usd } from "@/lib/view";

export function decisionTitle(h: Hour): string {
  const d = h.decision;
  if (d.kind === "buy") return d.approved ? "Bought after signature" : "Bought";
  if (d.kind === "waiting") return "Waiting for signature";
  if (d.kind === "dirty") return d.refusedPriceUSD !== undefined ? "Refused, over budget" : "Dirty, nothing offered";
  return "Not decided yet";
}

export function decisionLine(h: Hour): string {
  const d = h.decision;
  if (d.kind === "buy" || d.kind === "waiting") return `${d.plant}, ${kwh(d.kWh)} kWh for ${usd(d.priceUSD, 4)} USD`;
  if (d.kind === "dirty") return d.why;
  return "";
}

const DOT: Record<Hour["state"], string> = {
  real: "bg-green",
  bought: "bg-leaf",
  waiting: "border border-dashed border-green bg-green-wash",
  dirty: "bg-coral",
  future: "border line bg-paper",
};

export function DecisionRow({ h, dark = false }: { h: Hour; dark?: boolean }) {
  const d = h.decision;
  const amount = d.kind === "buy" ? usd(d.priceUSD, 4) : d.kind === "waiting" ? `${usd(d.priceUSD, 4)} held` : "Not paid";
  return (
    <li className={`border-t first:border-t-0 ${dark ? "border-paper/10" : "line"}`}>
      <Link href={`/hours?h=${h.id}`} scroll={false} className={`grid grid-cols-[48px_1fr_auto] items-start gap-3 py-3 ${dark ? "hover:bg-paper/5" : "hover:bg-paper"} -mx-2 rounded-xl px-2`}>
        <span className={`num pt-0.5 text-[13px] ${dark ? "text-paper/60" : "text-muted"}`}>{hh(h.lagos)}:00</span>
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-[15px] font-medium">
            <span className={`size-2.5 shrink-0 rounded-full ${DOT[h.state]}`} aria-hidden="true" />
            {decisionTitle(h)}
          </span>
          <span className={`mt-0.5 block text-[13px] leading-5 ${dark ? "text-paper/60" : "text-ink-2"}`}>{decisionLine(h)}</span>
        </span>
        <span className="num pt-0.5 text-right text-[13px]">{amount}</span>
      </Link>
    </li>
  );
}
