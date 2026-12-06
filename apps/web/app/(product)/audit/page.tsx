import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { dayShort, lagosClock, lagosDate } from "@/lib/time";
import type { AuditEntry } from "@/lib/types";
import { Filters, LedgerId, PageTitle, Pager, pageOf } from "@/components/ui";
import { ArrowUpRight, CloudSun } from "lucide-react";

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
  // The issuer's paid data, pinned on top: the latest WeatherXM purchase (x402 on Base) it checks readings against.
  const wxm = data.audit.filter((e) => e.topic === "issuer" && e.type === "weather.bought").at(-1);
  const baseTx = (e: AuditEntry) => (typeof e.data.baseTx === "string" && /^0x[0-9a-f]{64}$/i.test(e.data.baseTx) ? e.data.baseTx : null);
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
      {wxm ? (
        <section className="panel mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 text-[14px]">
          <CloudSun size={18} strokeWidth={1.6} className="text-green" aria-hidden="true" />
          <span className="text-ink">
            Paid data: the issuer bought {String(wxm.data.hours ?? 24)} hours of WeatherXM weather for {String(wxm.data.lat)}, {String(wxm.data.lon)} ({String(wxm.data.date)}) for{" "}
            {String(wxm.data.costUSD ?? "0.001").replace(/0+$/, "")} USDC over x402 on Base, and checks every reading against it.
          </span>
          <span className="num text-[12px] text-muted">
            {dayShort(lagosDate(new Date(wxm.at)))} {lagosClock(wxm.at)} · seq {wxm.seq}
          </span>
          {baseTx(wxm) ? (
            <a href={`https://basescan.org/tx/${baseTx(wxm)}`} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-0.5 text-[13px] text-ink underline decoration-ink/20 underline-offset-2 hover:decoration-ink/50">
              Basescan
              <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
            </a>
          ) : null}
        </section>
      ) : null}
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
                <td className={`px-3 py-2.5 pr-5 ${e.type === "reject" ? "text-coral-text" : "text-ink-2"}`}>{summary(e)}
                  {e.type === "weather.bought" && baseTx(e) ? (
                    <a href={`https://basescan.org/tx/${baseTx(e)}`} target="_blank" rel="noreferrer" className="ml-1.5 inline-flex items-center gap-0.5 text-ink underline decoration-ink/20 underline-offset-2">
                      Basescan
                      <ArrowUpRight size={11} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <Pager page={page} pages={pages} total={all.length} per={PER} href={href} />
    </>
  );
}
