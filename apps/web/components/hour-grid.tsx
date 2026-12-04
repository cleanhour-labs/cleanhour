import Link from "next/link";
import type { Day, Hour, HourState } from "@/lib/types";
import { STATE_LABEL, tally } from "@/lib/view";
import { dayLong, dayShort, hh, hourRange } from "@/lib/time";

export function cellClass(h: Pick<Hour, "state" | "isNow">) {
  return `cell cell-${h.state}${h.isNow ? " cell-now" : ""}`;
}

function cellLabel(h: Hour) {
  return `${dayLong(h.date)}, ${hourRange(h.lagos)}: ${h.isNow ? "now" : STATE_LABEL[h.state]}`;
}

export function HourCell({ h, href }: { h: Hour; href?: string }) {
  if (h.state === "future" && !h.isNow) return <span className={cellClass(h)} aria-label={cellLabel(h)} />;
  return <Link href={href ?? `/hours?h=${h.id}`} className={cellClass(h)} aria-label={cellLabel(h)} title={cellLabel(h)} scroll={false} />;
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
                    <HourCell h={h} />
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
