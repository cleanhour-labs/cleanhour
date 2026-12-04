import type { Metadata } from "next";
import Link from "next/link";
import { getData } from "@/lib/data";
import { dayShort, lagosClock, lagosDate } from "@/lib/time";
import type { AuditEntry } from "@/lib/types";
import { SourcePill } from "@/components/source-pill";
import { LedgerId, PageTitle } from "@/components/ui";

export const metadata: Metadata = { title: "Audit" };

const TOPICS = ["all", "buyer", "issuer", "seller"] as const;
type Topic = (typeof TOPICS)[number];

function summary(e: AuditEntry): string {
  const d = e.data;
  const s = (k: string) => (d[k] === undefined ? "" : String(d[k]));
  switch (e.type) {
    case "mint":
      return `Minted #${s("serial")} for ${s("plant")} ${s("hour")}, ${s("kWh")} kWh`;
    case "reject":
      return e.topic === "issuer" ? `Rejected ${s("plant")} ${s("hour")}: ${s("reason")}` : `Refused #${s("serial")} at ${s("price")} USD: ${s("reason")}`;
    case "buy":
      return `Bought #${s("serial")} for ${s("price")} USD`;
    case "sold":
      return `Sold #${s("serial")} for ${s("price")} USD`;
    case "schedule.waiting":
      return `Large buy #${s("serial")} for ${s("price")} USD waits for a signature`;
    case "schedule.approved":
      return `Schedule ${s("scheduleId")} signed by a person`;
    case "rate":
      return `USDC to naira rate ${s("usdcNgn")} from ${s("source")}`;
    case "budget.resize":
      return `Daily cap set to ${s("capUSD")} USD (₦${s("budgetNGN")})`;
    default:
      return JSON.stringify(d).slice(0, 120);
  }
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  const { topic } = await searchParams;
  const t: Topic = TOPICS.includes(topic as Topic) ? (topic as Topic) : "all";
  const data = await getData();
  const live = data.ids !== null;
  const rows = [...data.audit].reverse().filter((e) => t === "all" || e.topic === t).slice(0, 200);

  return (
    <>
      <PageTitle
        title="Audit"
        sub="Every agent writes what it did to its own audit topic on Hedera. These are those messages, newest first, read as data."
        right={<SourcePill source={data.source} />}
      />
      <nav aria-label="Filter by topic" className="mb-4 flex flex-wrap items-center gap-2">
        {TOPICS.map((x) => (
          <Link
            key={x}
            href={x === "all" ? "/audit" : `/audit?topic=${x}`}
            aria-current={t === x ? "page" : undefined}
            className={`rounded-full px-4 py-2 text-[14px] font-medium capitalize ${t === x ? "bg-ink text-paper" : "border line bg-surface text-ink-2 hover:bg-sunk"}`}
          >
            {x === "all" ? "All topics" : x}
          </Link>
        ))}
        {data.ids && t !== "all" ? (
          <span className="ml-2 text-[13px] text-ink-2">
            Topic <LedgerId id={data.ids.audit[t]} kind="topic" live={live} />
          </span>
        ) : null}
      </nav>
      <section className="panel overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead className="text-[12px] text-muted">
            <tr className="border-b line">
              <th className="px-5 py-3 font-normal">Seq</th>
              <th className="px-3 py-3 font-normal">Time (Lagos)</th>
              <th className="px-3 py-3 font-normal">Topic</th>
              <th className="px-3 py-3 font-normal">Type</th>
              <th className="px-3 py-3 pr-5 font-normal">What it says</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={`${e.topic}-${e.seq}`} className="border-b line align-top last:border-b-0">
                <td className="num px-5 py-2.5 text-muted">{e.seq}</td>
                <td className="num px-3 py-2.5 whitespace-nowrap">
                  {dayShort(lagosDate(new Date(e.at)))} {lagosClock(e.at)}
                </td>
                <td className="px-3 py-2.5 capitalize">{e.topic}</td>
                <td className="num px-3 py-2.5 whitespace-nowrap">{e.type}</td>
                <td className={`px-3 py-2.5 pr-5 ${e.type === "reject" ? "text-coral-text" : "text-ink-2"}`}>{summary(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="mt-3 text-[13px] text-muted">Showing the latest {rows.length} messages.</p>
    </>
  );
}
