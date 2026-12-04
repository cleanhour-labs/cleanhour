import type { Metadata } from "next";
import Link from "next/link";
import { getData } from "@/lib/data";
import { dayLong, hh } from "@/lib/time";
import { kwh } from "@/lib/view";
import type { Hour } from "@/lib/types";
import { DayBar, DecisionRow } from "@/components/decision-row";
import { Filters, PageTitle, Panel } from "@/components/ui";

export const metadata: Metadata = { title: "Decisions" };

const KINDS = [
  { id: "all", label: "All" },
  { id: "bought", label: "Bought" },
  { id: "waiting", label: "Awaiting signature" },
  { id: "dirty", label: "Dirty" },
  { id: "rejected", label: "Rejected readings" },
] as const;
type Kind = (typeof KINDS)[number]["id"];

const keep = (k: Kind) => (h: Hour) => {
  if (h.state === "future") return false;
  if (k === "bought") return h.decision.kind === "buy";
  if (k === "waiting") return h.decision.kind === "waiting";
  if (k === "dirty") return h.decision.kind === "dirty";
  if (k === "rejected") return h.rejections.length > 0;
  return true;
};

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  const k: Kind = KINDS.some((x) => x.id === kind) ? (kind as Kind) : "all";
  const data = await getData();
  const days = [...data.days].reverse().map((d) => ({ d, hours: [...d.hours].reverse().filter(keep(k)) })).filter((x) => x.hours.length);
  const count = (id: Kind) => data.days.flatMap((d) => d.hours).filter(keep(id)).length;

  return (
    <>
      <PageTitle title="Decisions" sub="Newest first. Open a row for the agent's reason." />
      <Filters label="Filter decisions" items={KINDS.map((x) => ({ href: x.id === "all" ? "/decisions" : `/decisions?kind=${x.id}`, label: x.label, count: count(x.id), on: k === x.id }))} />

      <div className="space-y-4">
        {days.map(({ d, hours }) => (
          <Panel key={d.date} title={dayLong(d.date)} className="enter">
            <DayBar hours={d.hours} />
            {k === "rejected" ? (
              <ul>
                {hours.flatMap((h) =>
                  h.rejections.map((r) => (
                    <li key={`${h.id}-${r.plant}`} className="border-t line first:border-t-0">
                      <Link href={`/hours?h=${h.id}`} scroll={false} className="-mx-2 grid grid-cols-[44px_1fr_auto] gap-x-2 rounded-[8px] px-2 py-3 transition-colors hover:bg-paper">
                        <span className="num pt-0.5 text-[12px] text-muted">{hh(h.lagos)}:00</span>
                        <span className="min-w-0 text-[14px]">
                          {r.plant}
                          <span className="num mt-0.5 block text-[12px] leading-5 text-coral-text">{r.reason}</span>
                        </span>
                        <span className="num pt-0.5 text-right text-[12px] text-ink-2">
                          {kwh(r.kWh)} kWh · #{r.meterSeq}
                        </span>
                      </Link>
                    </li>
                  )),
                )}
              </ul>
            ) : (
              <ul>
                {hours.map((h) => (
                  <DecisionRow key={h.id} h={h} />
                ))}
              </ul>
            )}
          </Panel>
        ))}
        {!days.length ? <p className="text-[14px] text-muted">None this week</p> : null}
      </div>
    </>
  );
}
