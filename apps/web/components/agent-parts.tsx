// Small pieces the Buyer and Seller pages share: a figure tile, an identity row, and a feed of the agent's own audit entries.
import { summary, typeTone } from "@/lib/audit-view";
import { lagosOf } from "@/lib/time";
import type { AuditEntry } from "@/lib/types";
import { hh, dayShort } from "@/lib/time";

export function Tile({ icon, k, v, unit, sub, tone }: { icon: React.ReactNode; k: string; v: string; unit?: string; sub?: React.ReactNode; tone?: "warn" | "good" }) {
  return (
    <div className="panel p-5">
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        {icon}
        {k}
      </p>
      <p className={`fig mt-2 text-[28px] leading-8 font-medium ${tone === "warn" ? "text-coral-text" : tone === "good" ? "text-green" : ""}`}>
        {v}
        {unit ? <span className="ml-1 text-[13px] font-normal text-muted">{unit}</span> : null}
      </p>
      {sub ? <p className="mt-1 text-[12px] text-muted">{sub}</p> : null}
    </div>
  );
}

export function IdRow({ icon, k, children }: { icon: React.ReactNode; k: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t line py-2 first:border-t-0">
      <dt className="flex items-center gap-1.5 text-[13px] text-ink-2">
        {icon}
        {k}
      </dt>
      <dd className="text-right text-[13px]">{children}</dd>
    </div>
  );
}

/** The newest entries first, one line each, coloured by kind. */
export function Feed({ entries, limit = 14 }: { entries: AuditEntry[]; limit?: number }) {
  const rows = [...entries].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  if (!rows.length) return <p className="text-[14px] text-muted">Nothing yet.</p>;
  return (
    <ul>
      {rows.map((e) => {
        const l = lagosOf(`${e.at.slice(0, 13)}Z`);
        return (
          <li key={`${e.topic}-${e.seq}`} className="grid grid-cols-[86px_112px_1fr] items-baseline gap-3 border-t line py-2.5 text-[13px] first:border-t-0">
            <span className="num text-[12px] text-muted">
              {dayShort(l.date)} {hh(l.hour)}:{e.at.slice(14, 16)}
            </span>
            <span className={`num w-fit truncate rounded-full px-2 py-0.5 text-[11px] ${typeTone(e.type)}`}>{e.type}</span>
            <span className="min-w-0 text-ink-2 line-clamp-2" title={summary(e)}>
              {summary(e)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
