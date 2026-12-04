import type { Metadata } from "next";
import Link from "next/link";
import { getData } from "@/lib/data";
import { plantByName } from "@/lib/config";
import { dayLong, hh } from "@/lib/time";
import { kwh } from "@/lib/view";
import type { Hour } from "@/lib/types";
import { DecisionRow } from "@/components/decision-row";
import { SourcePill } from "@/components/source-pill";
import { Chip, PageTitle, Panel, PlantTag } from "@/components/ui";

export const metadata: Metadata = { title: "Decisions" };

const KINDS = [
  { id: "all", label: "All" },
  { id: "bought", label: "Bought" },
  { id: "waiting", label: "Waiting" },
  { id: "dirty", label: "Dirty" },
  { id: "rejected", label: "Rejected offers" },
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
      <PageTitle title="Decisions" sub="What the buyer did with every hour, and why, newest first." right={<SourcePill source={data.source} />} />
      <nav aria-label="Filter decisions" className="mb-4 flex flex-wrap gap-2">
        {KINDS.map((x) => (
          <Link
            key={x.id}
            href={x.id === "all" ? "/decisions" : `/decisions?kind=${x.id}`}
            aria-current={k === x.id ? "page" : undefined}
            className={`rounded-full px-4 py-2 text-[14px] font-medium ${k === x.id ? "bg-ink text-paper" : "border line bg-surface text-ink-2 hover:bg-sunk"}`}
          >
            {x.label} <span className="num ml-1 text-[12px] opacity-70">{count(x.id)}</span>
          </Link>
        ))}
      </nav>

      <div className="space-y-4">
        {days.map(({ d, hours }) => (
          <Panel key={d.date} title={dayLong(d.date)}>
            {k === "rejected" ? (
              <ul className="space-y-3">
                {hours.flatMap((h) =>
                  h.rejections.map((r) => (
                    <li key={`${h.id}-${r.plant}`} className="rounded-2xl bg-coral-wash/50 p-4">
                      <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
                        <span className="num text-[13px] text-muted">{hh(h.lagos)}:00</span>
                        {r.plant} <PlantTag simulated={plantByName(r.plant)?.simulated ?? true} />
                        <Chip tone="coral">Rejected by the issuer</Chip>
                      </p>
                      <p className="mt-2 text-[14px] text-coral-text">{r.reason}</p>
                      <p className="num mt-1 text-[12px] text-ink-2">
                        {kwh(r.kWh)} kWh claimed from meter reading #{r.meterSeq}. No certificate was minted, so the buyer never saw it as an offer.
                      </p>
                      <Link href={`/hours?h=${h.id}`} scroll={false} className="mt-2 inline-block text-[13px] font-medium underline decoration-ink/30 underline-offset-4">
                        Open the hour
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
        {!days.length ? <p className="text-[14px] text-ink-2">Nothing here this week.</p> : null}
      </div>
    </>
  );
}
