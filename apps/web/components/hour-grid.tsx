import Link from "next/link";
import type { Day, Hour, HourState } from "@/lib/types";
import { STATE_LABEL, kwh, price, tally } from "@/lib/view";
import { dayLong, dayShort, hh, hourRange } from "@/lib/time";

export function cellClass(h: Pick<Hour, "state" | "isNow">) {
  return `cell cell-${h.state}${h.isNow ? " cell-now" : ""}`;
}

function cellLabel(h: Hour) {
  return `${dayLong(h.date)}, ${hourRange(h.lagos)}: ${h.isNow ? "now" : STATE_LABEL[h.state]}`;
}

export function HourCell({ h, href, align = "center" }: { h: Hour; href?: string; align?: TipAlign }) {
  if (h.state === "future" && !h.isNow) return <span className={cellClass(h)} aria-label={cellLabel(h)} />;
  return (
    <span className="tip-host relative block">
      <Link href={href ?? `/hours?h=${h.id}`} className={cellClass(h)} aria-label={cellLabel(h)} scroll={false} />
      <HourTip h={h} align={align} />
    </span>
  );
}

type TipAlign = "start" | "center" | "end";
const alignOf = (lagos: number): TipAlign => (lagos < 4 ? "start" : lagos > 19 ? "end" : "center");

/** The hover card: the hour at a glance, its header in the same colour as the square. */
function HourTip({ h, align }: { h: Hour; align: TipAlign }) {
  const d = h.decision;
  const pos = align === "start" ? "left-0" : align === "end" ? "right-0" : "left-1/2";
  const what =
    d.kind === "buy"
      ? { k: d.approved ? "Bought, signed" : d.partial ? "Partly covered" : "Bought", v: `${d.plant} · ${kwh(d.kWh)} kWh`, amt: price(d.priceUSD) }
      : d.kind === "waiting"
        ? { k: "Awaiting signature", v: `${d.plant} · ${kwh(d.kWh)} kWh`, amt: price(d.priceUSD) }
        : d.kind === "dirty"
          ? { k: d.overBudget ? "Over budget" : "Not covered", v: d.why, amt: "" }
          : { k: h.isNow ? "In progress" : "Not decided", v: "", amt: "" };
  return (
    <span role="tooltip" aria-hidden="true" className={`tip pointer-events-none absolute bottom-[calc(100%+8px)] z-30 w-[248px] overflow-hidden rounded-[12px] border line bg-surface text-left shadow-[0_12px_32px_rgb(0_0_0/0.18)] ${pos}`}>
      <span className={`tip-head tip-${h.state} flex items-center justify-between gap-3 px-3 py-2`}>
        <span className="text-[12px] font-medium">{STATE_LABEL[h.state]}</span>
        <span className="num text-[11px] opacity-80">
          {dayShort(h.date)} {hh(h.lagos)}:00
        </span>
      </span>
      <span className="block px-3 py-2.5">
        <span className="flex items-baseline justify-between gap-3 text-[13px] font-medium text-ink">
          {what.k}
          {what.amt ? <span className="num text-[12px] font-normal text-ink-2">{what.amt} USD</span> : null}
        </span>
        {what.v ? <span className="num mt-0.5 line-clamp-2 block text-[11px] leading-4 text-ink-2">{what.v}</span> : null}
        <span className="mt-2 grid grid-cols-3 gap-2 border-t line pt-2">
          <Stat k="Load" v={h.load ? `${kwh(h.load.covered)}/${kwh(h.load.kWh)}` : "n/a"} />
          <Stat k="Offers" v={String(h.offers.length)} />
          <Stat k="Refused" v={String(h.rejections.length + h.refused.length)} warn={h.rejections.length + h.refused.length > 0} />
        </span>
      </span>
    </span>
  );
}

function Stat({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <span className="block">
      <span className="block text-[10px] tracking-wide text-muted uppercase">{k}</span>
      <span className={`num block text-[12px] ${warn ? "text-coral-text" : "text-ink"}`}>{v}</span>
    </span>
  );
}

/** Days as rows, hours as columns (from 768 px). On phones the same week turns: days become columns. */
export function WeekGrid({ days, selected }: { days: Day[]; selected?: string }) {
  return (
    <>
      <div className="hidden md:block">
        <div className="grid gap-1" style={{ gridTemplateColumns: "64px repeat(24, minmax(0, 1fr))" }}>
          <span />
          {Array.from({ length: 24 }, (_, i) => (
            <span key={i} className="num pb-1 text-center text-[11px] text-muted">
              {hh(i)}
            </span>
          ))}
          {days.map((d) => {
            const t = tally(d.hours);
            return (
              <Row key={d.date}>
                <span className="self-center pr-2 leading-tight">
                  <span className="block text-[13px]">{dayShort(d.date)}</span>
                  <span className="num block text-[11px] text-muted">
                    {t.clean}/{t.decided}
                  </span>
                </span>
                {d.hours.map((h) => (
                  <span key={h.id} className={selected === h.id ? "rounded-[8px] ring-2 ring-ink ring-offset-1 ring-offset-surface" : undefined}>
                    <HourCell h={h} align={alignOf(h.lagos)} />
                  </span>
                ))}
              </Row>
            );
          })}
        </div>
      </div>
      <div className="md:hidden">
        <div className="grid gap-1" style={{ gridTemplateColumns: `28px repeat(${days.length}, minmax(0, 1fr))` }}>
          <span />
          {days.map((d) => (
            <span key={d.date} className="pb-1 text-center text-[12px] font-medium">
              {dayShort(d.date).split(" ")[0]}
            </span>
          ))}
          {Array.from({ length: 24 }, (_, i) => (
            <Row key={i}>
              <span className="num self-center text-[11px] text-muted">{hh(i)}</span>
              {days.map((d) => (
                <HourCell key={d.date} h={d.hours[i]} />
              ))}
            </Row>
          ))}
        </div>
      </div>
    </>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="contents">{children}</div>;
}

const KEY: HourState[] = ["real", "bought", "waiting", "dirty", "future"];

export function GridKey({ counts }: { counts: Record<HourState, number> }) {
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-2">
      {KEY.map((s) => (
        <li key={s} className="flex items-center gap-2">
          <span className={`cell cell-${s} size-3`} style={{ borderRadius: 3 }} aria-hidden="true" />
          {STATE_LABEL[s]}
          <span className="num text-[12px] text-muted">{counts[s]}</span>
        </li>
      ))}
    </ul>
  );
}
