import Link from "next/link";
import { ArrowRight, ArrowUpRight, Award, ChevronDown } from "lucide-react";
import type { Hour, HourState } from "@/lib/types";
import { hh, hourRange } from "@/lib/time";
import { STATE_LABEL, kwh, price, tally } from "@/lib/view";
import { Square } from "./ui";

export function decisionTitle(h: Hour): string {
  const d = h.decision;
  if (d.kind === "buy") return d.partial ? "Partly covered" : d.approved ? "Bought, signed" : "Bought";
  if (d.kind === "waiting") return "Awaiting signature";
  if (d.kind === "dirty") return d.overBudget ? "Over budget" : d.refusedPriceUSD !== undefined ? "Not signed" : "Not covered";
  return "Not decided";
}

/** The facts of a decision in a few words. The agent's own reason opens below the row. */
export function decisionLine(h: Hour): string {
  const d = h.decision;
  if (d.kind === "buy" || d.kind === "waiting") return `${d.plant} · ${kwh(d.kWh)} kWh`;
  if (d.kind === "dirty" && d.refusedPriceUSD !== undefined) return `asked ${price(d.refusedPriceUSD)} USD`;
  return "";
}

/** One decided hour. Click opens the facts in place; the full hour sheet stays one link away. */
export function DecisionRow({ h }: { h: Hour }) {
  const d = h.decision;
  const amount = d.kind === "buy" || d.kind === "waiting" ? price(d.priceUSD) : "";
  const line = decisionLine(h);
  const serials = d.kind === "buy" || d.kind === "waiting" ? (d.serials.length ? d.serials : [d.serial]).filter((x) => x > 0) : [];
  const cheapest = h.offers.length ? Math.min(...h.offers.map((o) => o.priceUSD)) : undefined;
  return (
    <li className="border-t line first:border-t-0">
      <details name="decision" className={`decision group -mx-2 rounded-[10px] decision-${h.state}`}>
        <summary className="grid h-11 cursor-pointer list-none grid-cols-[44px_16px_1fr_auto_16px] items-center gap-2 rounded-[10px] px-2 transition-colors hover:bg-paper [&::-webkit-details-marker]:hidden">
          <span className="num text-[12px] text-muted">{hh(h.lagos)}:00</span>
          <Square state={h.state} />
          <span className="min-w-0 truncate text-[14px]">
            {decisionTitle(h)}
            {line ? <span className="text-ink-2"> · {line}</span> : null}
          </span>
          <span className="num text-right text-[12px] text-ink-2">{amount}</span>
          <ChevronDown size={14} strokeWidth={1.6} className="text-muted transition-transform duration-200 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="decision-body mx-2 mb-3 rounded-[10px] px-4 py-3">
          <p className="text-[12px] text-ink-2">
            {hourRange(h.lagos)} · {STATE_LABEL[h.state]}
            {h.load ? ` · ${kwh(h.load.covered)} of ${kwh(h.load.kWh)} kWh covered` : ""}
          </p>
          {d.kind !== "none" ? <p className="num mt-2 text-[12px] leading-5 text-ink">{d.why}</p> : null}
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
            <span>{h.offers.length} offers{cheapest !== undefined ? `, cheapest ${price(cheapest)} USD` : ""}</span>
            {h.rejections.length ? <span className="text-coral-text">{h.rejections.length} readings refused</span> : null}
            {h.refused.length ? <span className="text-coral-text">{h.refused.length} offers refused</span> : null}
          </p>
          <p className="mt-3 flex flex-wrap items-center gap-2">
            {serials.slice(0, 4).map((x) => (
              <Link
                key={x}
                href={`/certificates/${x}`}
                className="group/cert inline-flex h-8 items-center gap-1.5 rounded-full border border-green/30 bg-green-wash pr-2.5 pl-2 text-[13px] text-green transition-[background-color,border-color,transform] hover:border-green/60 active:scale-[0.98]"
              >
                <Award size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>
                  Certificate <span className="num font-medium">#{x}</span>
                </span>
                <ArrowUpRight size={13} strokeWidth={1.8} className="transition-transform group-hover/cert:translate-x-0.5 group-hover/cert:-translate-y-0.5" aria-hidden="true" />
              </Link>
            ))}
            {serials.length > 4 ? <span className="text-[12px] text-muted">and {serials.length - 4} more</span> : null}
            <Link
              href={`/hours?h=${h.id}`}
              scroll={false}
              className="group/open ml-auto inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-ink px-3 text-[13px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]"
            >
              Open the hour
              <ArrowRight size={14} strokeWidth={1.8} className="transition-transform group-hover/open:translate-x-0.5" aria-hidden="true" />
            </Link>
          </p>
        </div>
      </details>
    </li>
  );
}

const ORDER: HourState[] = ["real", "bought", "waiting", "dirty"];
const BAR: Record<string, string> = { real: "bg-green", bought: "bg-leaf", waiting: "bg-green/35", dirty: "bg-[var(--dirty)]" };

/** A day in one line: a bar split by outcome, so the shape of the day reads before the rows. */
export function DayBar({ hours }: { hours: Hour[] }) {
  const t = tally(hours);
  if (!t.decided) return null;
  return (
    <div className="mb-3">
      <div className="flex h-2 overflow-hidden rounded-full bg-sunk" role="img" aria-label={`${t.clean} clean, ${t.waiting} waiting, ${t.dirty} dirty of ${t.decided}`}>
        {ORDER.map((s, i) =>
          t[s] ? <span key={s} className={`bar-x ${BAR[s]}`} style={{ width: `${(t[s] / t.decided) * 100}%`, animationDelay: `${i * 90}ms` }} /> : null,
        )}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 text-[12px] text-ink-2">
        <span className="text-green">{t.clean} clean</span>
        {t.waiting ? <span>{t.waiting} awaiting signature</span> : null}
        {t.dirty ? <span className="text-coral-text">{t.dirty} dirty</span> : null}
        <span className="text-muted">of {t.decided} decided</span>
      </p>
    </div>
  );
}
