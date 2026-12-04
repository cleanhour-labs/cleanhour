import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { SIMULATED_NOTE } from "@/lib/config";
import { dayShort } from "@/lib/time";
import { allHours, findHour, pct, tally, weekCost, usd } from "@/lib/view";
import { GridKey, WeekGrid } from "@/components/hour-grid";
import { HourSheet } from "@/components/hour-sheet";
import { SourcePill } from "@/components/source-pill";
import { PageTitle } from "@/components/ui";

export const metadata: Metadata = { title: "Hours" };

export default async function HoursPage({ searchParams }: { searchParams: Promise<{ h?: string }> }) {
  const { h } = await searchParams;
  const data = await getData();
  const hours = allHours(data);
  const t = tally(hours);
  const cost = weekCost(data);
  const open = h ? findHour(data, h) : undefined;
  const first = data.days[0].date;
  const last = data.days.at(-1)!.date;

  const figures = [
    { k: "Hourly matching", v: `${pct(t.clean, t.decided)}%`, s: `${t.clean} of ${t.decided} hours`, tone: "text-green" },
    { k: "Real roof", v: `${t.real} h`, s: "bought from roof-lagos" },
    { k: "Simulated plants", v: `${t.bought} h`, s: "solar-sim and wind-sim" },
    { k: "Spent", v: usd(cost.purchases), s: `USD, plus ${usd(cost.fees, 4)} in fees` },
    { k: "Dirty", v: `${t.dirty} h`, s: "grid power accepted", tone: "text-coral-text" },
  ];

  return (
    <>
      <PageTitle
        title="Hours"
        sub={
          <>
            One square per hour of the data centre&apos;s power, {dayShort(first)} to {dayShort(last)}.
            <span className="mt-1 block text-muted">{SIMULATED_NOTE}</span>
          </>
        }
        right={<SourcePill source={data.source} />}
      />

      <dl className="panel grid grid-cols-2 divide-y line sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
        {figures.map((f) => (
          <div key={f.k} className="line p-4 md:p-5">
            <dt className="text-[13px] text-ink-2">{f.k}</dt>
            <dd className={`num mt-1 text-[26px] leading-tight ${f.tone ?? ""}`}>{f.v}</dd>
            <dd className="mt-1 text-[12px] text-muted">{f.s}</dd>
          </div>
        ))}
      </dl>

      <section className="panel mt-4 p-4 md:p-6" aria-label="Hour grid">
        <WeekGrid days={data.days} selected={open?.id} />
        <div className="mt-5 border-t line pt-4">
          <GridKey counts={{ real: t.real, bought: t.bought, waiting: t.waiting, dirty: t.dirty, future: t.future }} />
        </div>
      </section>

      <div className="mt-6 grid gap-5 text-[14px] leading-6 text-ink-2 md:grid-cols-3">
        <p>
          <span className="block font-medium text-ink">Select an hour</span>
          It opens the readings, every offer the buyer saw, what it decided and why, and the certificate if one was bought.
        </p>
        <p>
          <span className="block font-medium text-ink">Why hourly</span>
          A yearly claim counts a sunny noon against a dark night. Here an hour is clean only if a certificate for that same hour covers it.
        </p>
        <p>
          <span className="block font-medium text-ink">Keyboard</span>
          Tab moves through the hours, Enter opens one. Each square is announced with its day, hour and outcome.
        </p>
      </div>

      {open ? <HourSheet h={open} data={data} closeHref="/hours" /> : null}
    </>
  );
}
