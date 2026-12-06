import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { getData, getNet } from "@/lib/data";
import { explorerFor } from "@/lib/network";
import { pickDay, proofBoxes, proofTotals, type ProofBox } from "@/lib/proof";
import { dayLong, dayShort, hh } from "@/lib/time";
import { kwh, usd } from "@/lib/view";
import { Figures, PageTitle } from "@/components/ui";

export const metadata: Metadata = { title: "Proof" };

export default async function ProofPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const { d } = await searchParams;
  const data = await getData();
  const { day, prev, next } = pickDay(data, d);
  // Burn links only for live data: a sample id on HashScan would point at something that never happened.
  const hashscan = data.ids ? explorerFor(await getNet()) : null;

  if (!day) {
    return (
      <>
        <PageTitle live={new Date().toISOString()} title="Proof" sub="dc-lagos, one Lagos day hour by hour" />
        <section className="panel p-6 text-[14px] text-ink-2">No days to show yet.</section>
      </>
    );
  }

  const boxes = proofBoxes(day, data);
  const t = proofTotals(boxes, day);

  return (
    <>
      <PageTitle live={new Date().toISOString()} title="Proof" sub={`dc-lagos, ${dayLong(day.date)}, Lagos time`} right={<DayPicker prev={prev} next={next} date={day.date} />} />

      <Figures
        items={[
          { k: "Clean hours", v: `${t.clean}`, unit: "of 24" },
          { k: "kWh matched", v: kwh(t.kWh), unit: "kWh" },
          { k: "Spent", v: usd(t.spentUSD), unit: "USD" },
        ]}
      />

      <section className="panel mt-4 p-4 md:p-6" aria-label="The day's 24 hours">
        <ol className="grid grid-cols-4 gap-2 md:grid-cols-6 md:gap-3">
          {boxes.map((b) => (
            <li key={b.hour.id}>
              <Box b={b} burnHref={hashscan?.tx} />
            </li>
          ))}
        </ol>
        <ul className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-t line pt-4 text-[13px] text-ink-2">
          <Key cls="tip-real" label="Clean, real roof" />
          <Key cls="tip-bought" label="Clean, simulated plant" />
          <Key cls="bg-ink/[0.08]" label="Not clean, with the reason" />
        </ul>
      </section>

      <section className="panel mt-4 p-4 md:p-6" aria-label="Annual against hourly">
        <h2 className="panel-title">Annual vs hourly</h2>
        <div className="mt-4 grid gap-3">
          <Strip label="Yearly certificate">
            <span className="flex h-7 flex-1 items-center rounded-[6px] px-3 text-[12px] font-medium tip-real">100% green</span>
          </Strip>
          <Strip label="Hour by hour">
            <span className="flex h-7 flex-1 gap-[2px]">
              {boxes.map((b) => (
                <span key={b.hour.id} title={`${hh(b.hour.lagos)}:00`} className={`flex-1 rounded-[3px] ${b.clean ? "bg-green" : "bg-ink/[0.12]"}`} />
              ))}
            </span>
          </Strip>
        </div>
        <p className="mt-4 text-[13px] text-ink-2">
          A yearly total nets midday surplus against the night, so every hour looks green. Hour by hour, {24 - t.clean} of these 24 hours had no matched clean supply.
        </p>
      </section>
    </>
  );
}

function DayPicker({ prev, next, date }: { prev?: string; next?: string; date: string }) {
  const btn = "inline-flex h-8 items-center gap-1 rounded-[8px] px-2 text-[13px] transition-colors";
  const on = `${btn} border line bg-surface text-ink hover:bg-paper`;
  const off = `${btn} border line text-muted opacity-50`;
  return (
    <nav aria-label="Day" className="flex items-center gap-2">
      {prev ? (
        <Link href={`/proof?d=${prev}`} className={on} scroll={false}>
          <ChevronLeft size={14} strokeWidth={1.6} aria-hidden="true" /> {dayShort(prev)}
        </Link>
      ) : (
        <span className={off}>
          <ChevronLeft size={14} strokeWidth={1.6} aria-hidden="true" /> Earlier
        </span>
      )}
      <span className="num px-1 text-[13px] font-medium">{date}</span>
      {next ? (
        <Link href={`/proof?d=${next}`} className={on} scroll={false}>
          {dayShort(next)} <ChevronRight size={14} strokeWidth={1.6} aria-hidden="true" />
        </Link>
      ) : (
        <span className={off}>
          Later <ChevronRight size={14} strokeWidth={1.6} aria-hidden="true" />
        </span>
      )}
    </nav>
  );
}

/** One hour. Clean: its certificates and their burns. Not clean: the reason, opening the hour panel. */
function Box({ b, burnHref }: { b: ProofBox; burnHref?: (id: string) => string }) {
  const time = <span className="num text-[15px] font-medium md:text-[17px]">{hh(b.hour.lagos)}:00</span>;
  const base = "flex min-h-[112px] flex-col gap-1 rounded-[12px] p-2.5 md:min-h-[128px] md:p-3";
  if (!b.clean) {
    const future = b.hour.state === "future" && !b.hour.isNow;
    const cls = `${base} ${future ? "border line text-muted" : "bg-ink/[0.08] text-ink-2"} ${b.hour.isNow ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`;
    const body = (
      <>
        {time}
        <span title={b.reason} className="line-clamp-3 text-[12px] leading-4">
          {b.reason}
        </span>
      </>
    );
    return future ? <div className={cls}>{body}</div> : <Link href={`/hours?h=${b.hour.id}`} className={`${cls} transition-colors hover:bg-ink/[0.12]`}>{body}</Link>;
  }
  return (
    <div className={`${base} ${b.roof ? "tip-real" : "tip-bought"}`}>
      <span className="flex items-baseline justify-between gap-1">
        {time}
        <span className="text-[11px] opacity-80">{b.roof ? "Real roof" : "Simulated"}</span>
      </span>
      <span className="num text-[12px] opacity-90">{kwh(b.kWh)} kWh</span>
      <span className="mt-auto flex flex-wrap gap-x-2 gap-y-0.5 text-[11px]">
        {b.certs.slice(0, 3).map((c) => (
          <span key={c.serial} className="inline-flex items-center gap-1">
            <Link href={`/certificates/${c.serial}`} className="num underline decoration-current/40 underline-offset-2 hover:decoration-current">
              #{c.serial}
            </Link>
            {c.burnTx && burnHref ? (
              <a href={burnHref(c.burnTx)} target="_blank" rel="noreferrer" aria-label={`Retirement of certificate ${c.serial} on HashScan`} className="inline-flex items-center underline decoration-current/40 underline-offset-2 hover:decoration-current">
                retired
                <ArrowUpRight size={11} strokeWidth={1.6} aria-hidden="true" />
              </a>
            ) : c.burnTx ? (
              <span className="opacity-80">retired</span>
            ) : null}
          </span>
        ))}
        {b.certs.length > 3 ? <span className="opacity-80">+{b.certs.length - 3}</span> : null}
      </span>
    </div>
  );
}

function Key({ cls, label }: { cls: string; label: string }) {
  return (
    <li className="flex items-center gap-2">
      <span className={`size-3 rounded-[3px] ${cls}`} aria-hidden="true" />
      {label}
    </li>
  );
}

function Strip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[120px] shrink-0 text-[13px] text-ink-2 md:w-[140px]">{label}</span>
      {children}
    </div>
  );
}
