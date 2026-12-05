import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { dayShort, lagosClock, lagosDate } from "@/lib/time";
import type { AuditEntry } from "@/lib/types";
import { Filters, LedgerId, PageTitle, Pager, pageOf } from "@/components/ui";

const PER = 30;

import { summary, typeTone } from "@/lib/audit-view";

export const metadata: Metadata = { title: "Audit" };

const TOPICS = ["all", "buyer", "issuer", "seller"] as const;
type Topic = (typeof TOPICS)[number];


export default async function AuditPage({ searchParams }: { searchParams: Promise<{ topic?: string; page?: string }> }) {
  const { topic, page: rawPage } = await searchParams;
  const t: Topic = TOPICS.includes(topic as Topic) ? (topic as Topic) : "all";
  const data = await getData();
  const live = data.ids !== null;
  const ens = data.ids?.ens;
  const agentName = (topic: AuditEntry["topic"]) => (ens && topic !== "seller" ? (topic === "buyer" ? ens.buyer : ens.issuer) : topic);
  const all = [...data.audit].reverse().filter((e) => t === "all" || e.topic === t);
  const pages = Math.max(1, Math.ceil(all.length / PER));
  const page = pageOf(rawPage, pages);
  const rows = all.slice((page - 1) * PER, page * PER);
  const href = (n: number) => {
    const p = new URLSearchParams();
    if (t !== "all") p.set("topic", t);
    if (n > 1) p.set("page", String(n));
    return `/audit${p.size ? `?${p}` : ""}`;
  };

  return (
    <>
      <PageTitle title="Audit" sub="Newest first" />
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <Filters label="Filter by agent" items={TOPICS.map((x) => ({ href: x === "all" ? "/audit" : `/audit?topic=${x}`, label: x === "all" ? "All" : x[0].toUpperCase() + x.slice(1), on: t === x }))} />
        {data.ids && t !== "all" ? <LedgerId id={data.ids.audit[t]} kind="topic" live={live} /> : null}
      </div>
      <section className="panel overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead className="text-[12px] text-muted">
            <tr className="border-b line">
              <th className="px-5 py-3 font-normal">Seq</th>
              <th className="px-3 py-3 font-normal">Lagos time</th>
              <th className="px-3 py-3 font-normal">Agent</th>
              <th className="px-3 py-3 font-normal">Type</th>
              <th className="px-3 py-3 pr-5 font-normal">Message</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e, i) => (
              <tr key={`${e.topic}-${e.seq}`} className="ledger-row border-b line align-top transition-colors last:border-b-0 hover:bg-paper" style={{ animationDelay: `${Math.min(i, 12) * 16}ms` }}>
                <td className="num px-5 py-2.5 text-muted">{e.seq}</td>
                <td className="num px-3 py-2.5 whitespace-nowrap">
                  {dayShort(lagosDate(new Date(e.at)))} {lagosClock(e.at)}
                </td>
                <td className="num px-3 py-2.5 whitespace-nowrap text-[12px]">{agentName(e.topic)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <span className={`num rounded-[6px] px-1.5 py-0.5 text-[12px] ${typeTone(e.type)}`}>{e.type}</span>
                </td>
                <td className={`px-3 py-2.5 pr-5 ${e.type === "reject" ? "text-coral-text" : "text-ink-2"}`}>{summary(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <Pager page={page} pages={pages} total={all.length} per={PER} href={href} />
    </>
  );
}
