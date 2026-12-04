"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { HourState } from "@/lib/types";
import { Meter } from "./meter";

export interface PlayHour {
  id: string;
  lagos: number;
  state: HourState;
  isNow: boolean;
  plant?: string;
  kWh?: number;
  priceUSD?: number;
  outcome: string;
}

const MS_PER_HOUR = 300;
const hh = (n: number) => String(n).padStart(2, "0");
const clock = (t: number) => `${hh(Math.min(23, Math.floor(t)))}:${hh(Math.floor((t % 1) * 60))}`;
const x = (t: number) => (t / 24) * 240; // hour -> svg x, the same axis as the cells below
const pctLeft = (t: number) => `${(t / 24) * 100}%`;

/**
 * Today in Lagos, played once: the sun crosses its arc, each hour's square fills in as it ends,
 * and the buyer's ledger prints a line for it. It stops on "now". Replay runs it again.
 */
export function DayPlay({ dateLabel, hours, sunrise, sunset, capUSD }: { dateLabel: string; hours: PlayHour[]; sunrise: number; sunset: number; capUSD: number }) {
  const nowIdx = hours.findIndex((h) => h.isNow);
  const end = nowIdx === -1 ? 24 : nowIdx;
  const [t, setT] = useState(end); // server render and no-JS show the finished day
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);

  const play = useCallback(() => {
    cancelAnimationFrame(raf.current);
    const start = performance.now();
    const total = end * MS_PER_HOUR;
    setPlaying(true);
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / total);
      setT(p * end);
      if (p < 1) raf.current = requestAnimationFrame(step);
      else setPlaying(false);
    };
    raf.current = requestAnimationFrame(step);
  }, [end]);

  // Before the first paint on the client, rewind to midnight, then play.
  useLayoutEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setT(0);
  }, []);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setTimeout(play, 500);
    return () => {
      clearTimeout(id);
      cancelAnimationFrame(raf.current);
    };
  }, [play]);

  const done = hours.filter((h) => h.lagos + 1 <= t + 1e-6 && h.lagos < end);
  const clean = done.filter((h) => h.state === "real" || h.state === "bought").length;
  // Only hours actually bought count as spent; a buy waiting for a signature has not been paid.
  const spent = done.reduce((s, h) => s + (h.state === "real" || h.state === "bought" ? (h.priceUSD ?? 0) : 0), 0);
  const ledger = done.slice(-4);

  // Sun on a half ellipse between sunrise and sunset, peaking near the top of the box.
  const x1 = x(sunrise);
  const x2 = x(sunset);
  const rx = (x2 - x1) / 2;
  const ry = 50;
  const base = 62;
  const frac = (t - sunrise) / (sunset - sunrise);
  const up = frac > 0 && frac < 1;
  const theta = Math.PI * (1 - Math.min(1, Math.max(0, frac)));
  const sx = x1 + rx + rx * Math.cos(theta);
  const sy = base - ry * Math.sin(theta);
  const arc = `M ${x1} ${base} A ${rx} ${ry} 0 0 1 ${x2} ${base}`;

  return (
    <div className="rounded-[var(--radius-panel)] border line bg-surface p-5 shadow-[0_8px_24px_rgb(21_22_26/0.06)] md:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[15px] font-medium">{dateLabel}, Lagos</p>
        <p className="num text-[13px] text-ink-2" aria-live="off">
          {clock(t)}
        </p>
      </div>

      <div className="relative mt-4">
        <svg viewBox="0 0 240 66" className="block w-full overflow-visible" aria-hidden="true">
          <line x1="0" x2="240" y1={base} y2={base} stroke="rgb(21 22 26 / 0.14)" strokeWidth="0.5" />
          <path d={arc} fill="none" stroke="rgb(21 22 26 / 0.18)" strokeWidth="0.6" strokeDasharray="1.5 2" />
          <path d={arc} fill="none" stroke="var(--color-sun)" strokeWidth="1.2" strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - Math.min(1, Math.max(0, frac))} />
          <circle cx={sx} cy={sy} r="4.5" fill="var(--color-sun)" opacity={up ? 1 : 0} />
        </svg>
        <div className="num relative h-4 text-[11px] text-muted">
          <span className="absolute -translate-x-1/2" style={{ left: pctLeft(sunrise) }}>
            06:41
          </span>
          <span className="absolute -translate-x-1/2" style={{ left: pctLeft(sunset) }}>
            18:39
          </span>
        </div>
      </div>

      <div className="mt-2 grid gap-[3px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
        {hours.map((h) => {
          const filled = h.lagos < end && h.lagos + 1 <= t + 1e-6;
          const cls = filled ? `cell-${h.state}` : `cell-future${h.isNow && t >= end - 1e-6 ? " cell-now" : ""}`;
          return <span key={h.id} className={`cell ${cls}`} style={{ borderRadius: 4 }} title={`${hh(h.lagos)}:00`} />;
        })}
      </div>
      <div className="num mt-1.5 flex justify-between text-[11px] text-muted">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>

      <div className="mt-5 border-t line pt-4">
        <p className="text-[13px] text-ink-2">Ledger</p>
        <ol className="mt-2 h-[136px] overflow-hidden" aria-label="Latest decisions">
          {ledger.map((h) => (
            <li key={h.id} className="ledger-row grid h-[34px] grid-cols-[48px_1fr_auto] items-center gap-3 border-b line text-[13px] last:border-b-0 sm:grid-cols-[48px_92px_1fr_auto]">
              <span className="num text-ink-2">{hh(h.lagos)}:00</span>
              <span className="hidden truncate sm:block">{h.plant ?? "no offer"}</span>
              <span className="flex items-center gap-2 truncate">
                <span className={`cell cell-${h.state} size-2.5 shrink-0`} style={{ borderRadius: 3 }} aria-hidden="true" />
                <span className="truncate">{h.outcome}</span>
              </span>
              <span className="num text-right text-ink-2">{h.priceUSD !== undefined && h.state !== "dirty" ? `${h.priceUSD.toFixed(4)}` : ""}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-4 flex items-end justify-between gap-4 border-t line pt-4">
        <div className="flex gap-8">
          <div>
            <p className="text-[13px] text-ink-2">Clean hours</p>
            <p className="mt-1 text-[24px] leading-none font-medium">
              <Meter value={`${clean}`} /> <span className="num text-[14px] text-muted">of {done.length}</span>
            </p>
          </div>
          <div>
            <p className="text-[13px] text-ink-2">Spent, USD</p>
            <p className="mt-1 text-[24px] leading-none font-medium">
              <Meter value={spent.toFixed(4)} /> <span className="num text-[14px] text-muted">of {capUSD.toFixed(2)}</span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={play}
          disabled={playing}
          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[13px] text-ink-2 transition-colors hover:bg-sunk hover:text-ink disabled:opacity-0"
        >
          <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />
          Replay
        </button>
      </div>
    </div>
  );
}
