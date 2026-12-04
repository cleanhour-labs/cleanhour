import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { dayShort, lagosClock, lagosDate } from "@/lib/time";
import type { AuditEntry } from "@/lib/types";
import { Filters, LedgerId, PageTitle } from "@/components/ui";

export const metadata: Metadata = { title: "Audit" };

const TOPICS = ["all", "buyer", "issuer", "seller"] as const;
type Topic = (typeof TOPICS)[number];

function summary(e: AuditEntry): string {
  const d = e.data;
  const s = (k: string) => (d[k] === undefined || d[k] === null || typeof d[k] === "object" ? "" : String(d[k]));
  const list = (k: string) => (Array.isArray(d[k]) ? (d[k] as unknown[]).filter((x) => typeof x === "string" || typeof x === "number").map(String) : []);
  const serials = () => {
    const xs = list("serials").length ? list("serials") : s("serial") ? [s("serial")] : [];
    return xs.length > 3 ? `#${xs[0]} and ${xs.length - 1} more` : xs.map((x) => `#${x}`).join(", ");
  };
  const usd = (k: string) => (s(k) ? `${s(k)} USD` : "");
  switch (e.type) {
    case "mint": {
      const chunks = Array.isArray(d.chunks) ? (d.chunks as { serial?: unknown }[]).map((c) => c?.serial).filter((x) => Number.isInteger(x)) : [];
      const first = chunks.length ? `#${chunks[0]}${chunks.length > 1 ? ` to #${chunks.at(-1)}` : ""}` : `#${s("serial")}`;
      return `Minted ${first}: ${s("plant")} ${s("hour")}, ${s("kWh")} kWh`;
    }
    case "deliver":
      return `Delivered ${serials()} to ${s("to")}`;
    case "burn":
      return `Burned ${serials()}`;
    case "reject":
      if (e.topic === "issuer") return `Rejected ${s("plant")} ${s("hour")}: ${s("reason")}`;
      return `Refused ${s("offerId") || serials()}: ${list("reasons").join("; ") || s("reason")}`;
    case "untrusted-note":
      return `Note on ${s("offerId")}, kept as data: "${s("note").slice(0, 80)}"`;
    case "buy":
      return `Bought ${serials()} for ${usd("price")}`;
    case "sold":
      return `Sold #${s("serial")} for ${usd("price")}`;
    case "schedule.create":
      return `Schedule ${s("scheduleId")} created for ${s("hour")}, ${usd("priceUSD") || usd("price")}`;
    case "schedule.waiting":
      return `Schedule ${s("scheduleId")} for ${s("hour") || serials()} awaits a signature, ${usd("priceUSD") || usd("price")}`;
    case "schedule.approved":
      return `Schedule ${s("scheduleId")} signed by a person`;
    case "retire.return":
      return `Returned ${serials()} to retire for ${s("claim")}`;
    case "retire.burned":
      return `Retired ${serials()} for ${s("claim")}`;
    case "book":
      return `${s("hour") || s("day")}: ${s("action")}${d.clean === true ? ", clean" : d.clean === false ? ", dirty" : ""}${s("why") ? `. ${s("why")}` : ""}`;
    case "plan":
      return `Plan for ${s("day")}: ${Array.isArray(d.shifts) ? d.shifts.length : 0} jobs moved`;
    case "plan.shift":
      return `Moved ${s("job")} from ${s("from")} to ${s("to")}`;
    case "storage.charge":
      return `Charged ${s("plant")} with ${serials()}: ${s("kWh")} kWh in, ${s("stored")} kWh stored, ${s("socAfter")} kWh held`;
    case "storage.discharge":
      return `${s("plant")} discharged ${s("kWh")} kWh for ${s("hour")}, ${s("socAfter")} kWh left`;
    case "coverage":
      return `${s("day")}: ${s("cleanHours")} clean hours, ${s("matchedShare")}% matched, baseline ${s("baselineMatchedShare")}%`;
    case "rate":
      return `USDC to naira rate ${s("usdcNgn")} from ${s("source")}`;
    case "budget.resize":
      return `Daily cap set to ${usd("capUSD")} (₦${s("budgetNGN")})`;
    case "issue.request":
      return `Asked the issuer to certify ${list("hours").length || ""} ${s("plant")} hours`;
    case "explain":
      return `"${s("text").slice(0, 140)}"`;
    default:
      return JSON.stringify(d).slice(0, 120);
  }
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  const { topic } = await searchParams;
  const t: Topic = TOPICS.includes(topic as Topic) ? (topic as Topic) : "all";
  const data = await getData();
  const live = data.ids !== null;
  const ens = data.ids?.ens;
  const agentName = (topic: AuditEntry["topic"]) => (ens && topic !== "seller" ? (topic === "buyer" ? ens.buyer : ens.issuer) : topic);
  const rows = [...data.audit].reverse().filter((e) => t === "all" || e.topic === t).slice(0, 200);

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
            {rows.map((e) => (
              <tr key={`${e.topic}-${e.seq}`} className="border-b line align-top last:border-b-0">
                <td className="num px-5 py-2.5 text-muted">{e.seq}</td>
                <td className="num px-3 py-2.5 whitespace-nowrap">
                  {dayShort(lagosDate(new Date(e.at)))} {lagosClock(e.at)}
                </td>
                <td className="num px-3 py-2.5 whitespace-nowrap text-[12px]">{agentName(e.topic)}</td>
                <td className="num px-3 py-2.5 whitespace-nowrap">{e.type}</td>
                <td className={`px-3 py-2.5 pr-5 ${e.type === "reject" ? "text-coral-text" : "text-ink-2"}`}>{summary(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="mt-3 text-[12px] text-muted">Latest {rows.length}</p>
    </>
  );
}
