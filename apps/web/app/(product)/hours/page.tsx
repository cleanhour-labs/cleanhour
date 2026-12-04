import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { dayShort } from "@/lib/time";
import { allHours, findHour, pct, price, tally, usd, weekCost } from "@/lib/view";
import { GridKey, WeekGrid } from "@/components/hour-grid";
import { HourSheet } from "@/components/hour-sheet";
import { Figures, PageTitle } from "@/components/ui";

export const metadata: Metadata = { title: "Hours" };

export default async function HoursPage({ searchParams }: { searchParams: Promise<{ h?: string }> }) {
  const { h } = await searchParams;
  const data = await getData();
  const t = tally(allHours(data));
  const cost = weekCost(data);
  const open = h ? findHour(data, h) : undefined;

  return (
    <>
      <PageTitle title="Hours" sub={`${dayShort(data.days[0].date)} to ${dayShort(data.days.at(-1)!.date)}, Lagos time`} />

      <Figures
        items={[
          { k: "Clean", v: `${pct(t.clean, t.decided)}%`, s: `${t.clean} of ${t.decided} hours` },
          { k: "Real roof", v: String(t.real), unit: "h" },
          { k: "Simulated plants", v: String(t.bought), unit: "h" },
          { k: "Spent", v: usd(cost.purchases), unit: "USD", s: `${price(cost.fees)} USD in fees` },
          { k: "Dirty", v: String(t.dirty), unit: "h", tone: "coral" },
        ]}
      />

      <section className="panel mt-4 p-4 md:p-6" aria-label="Hour grid">
        <WeekGrid days={data.days} selected={open?.id} />
        <div className="mt-5 border-t line pt-4">
          <GridKey counts={{ real: t.real, bought: t.bought, waiting: t.waiting, dirty: t.dirty, future: t.future }} />
        </div>
      </section>

      {open ? <HourSheet h={open} data={data} closeHref="/hours" /> : null}
    </>
  );
}
