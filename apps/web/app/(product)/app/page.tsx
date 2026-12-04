import type { Metadata } from "next";
import Link from "next/link";
import { getData } from "@/lib/data";
import { PLANTS } from "@/lib/config";
import { dayLong, dayShort, hh, lagosOf } from "@/lib/time";
import { allHours, kwh, kwhBought, pct, price, tally, today, usd } from "@/lib/view";
import { DecisionRow } from "@/components/decision-row";
import { GridKey, WeekGrid } from "@/components/hour-grid";
import { ButtonLink, EnsName, Figures, PageTitle, Panel, PlantTag, Square, TextLink } from "@/components/ui";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage() {
  const data = await getData();
  const day = today(data);
  const hours = allHours(data);
  const week = tally(hours);
  const now = lagosOf(data.nowHour);
  const decided = day.hours.filter((h) => h.state !== "future");
  const waiting = hours.filter((h) => h.decision.kind === "waiting");
  const certs = data.certificates.filter((c) => c.sale).length;
  const ens = data.ids?.ens;
  const cov = day.coverage;

  return (
    <>
      <PageTitle
        title="Overview"
        sub={
          <>
            {dayLong(day.date)}, {hh(now.hour)}:00 Lagos
            {ens ? (
              <>
                {" · "}
                <EnsName name={ens.buyer} />
              </>
            ) : null}
          </>
        }
      />

      {waiting.map((h) =>
        h.decision.kind === "waiting" ? (
          <div key={h.id} className="panel mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
            <Square state="waiting" size={14} />
            <p className="min-w-0 flex-1 text-[14px]">
              <span className="font-medium">
                {dayShort(h.date)}, {hh(h.lagos)}:00 awaits your signature
              </span>
              <span className="text-ink-2">
                {" "}
                · {h.decision.plant} · {kwh(h.decision.kWh)} kWh · {price(h.decision.priceUSD)} USD
              </span>
            </p>
            <ButtonLink href="/controls">Review</ButtonLink>
          </div>
        ) : null,
      )}

      <Figures
        items={[
          { k: "Clean hours, this week", v: `${pct(week.clean, week.decided)}%`, s: `${week.clean} of ${week.decided} hours` },
          { k: "Bought, this week", v: kwh(kwhBought(hours)), unit: "kWh", s: `${certs} certificates` },
          { k: "Spent today", v: usd(day.book.purchasesUSD), unit: "USD", s: `of ${usd(day.book.capUSD)} cap` },
          { k: "Dirty hours, this week", v: String(week.dirty), s: `${pct(week.dirty, week.decided)}% of decided hours`, tone: "coral" },
        ]}
      />

      <Panel className="mt-4" title="This week" action={<TextLink href="/hours">Hours</TextLink>}>
        <WeekGrid days={data.days} />
        <div className="mt-5 border-t line pt-4">
          <GridKey counts={{ real: week.real, bought: week.bought, waiting: week.waiting, dirty: week.dirty, future: week.future }} />
        </div>
      </Panel>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Panel title="Today" action={<TextLink href="/decisions">Decisions</TextLink>}>
          {decided.length ? (
            <ul>
              {[...decided].reverse().slice(0, 8).map((h) => (
                <DecisionRow key={h.id} h={h} />
              ))}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">No hour has ended yet</p>
          )}
        </Panel>
        <div className="grid content-start gap-4">
        {day.shifts.length || cov ? (
          <Panel title="Today's plan">
            {cov ? (
              <p className="text-[14px]">
                <span className="fig text-[24px] font-medium">{cov.matchedShare}%</span>
                <span className="text-ink-2"> of load matched</span>
                <span className="mt-1 block text-[13px] text-muted">
                  {cov.cleanHours} clean hours · baseline {cov.baselineMatchedShare}%
                </span>
                {cov.storage ? (
                  <span className="mt-1 block text-[13px] text-muted">
                    Battery: {cov.storage.withBattery} clean hours with it, {cov.storage.withoutBattery} without
                  </span>
                ) : null}
              </p>
            ) : null}
            {day.shifts.length ? (
              <ul className={cov ? "mt-4 border-t line pt-2" : ""}>
                {day.shifts.map((x) => (
                  <li key={x.job} className="flex h-9 items-center justify-between gap-3 text-[14px]">
                    <span>{x.job}</span>
                    <span className="num text-[12px] text-ink-2">
                      moved {x.from} to {x.to}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>
        ) : null}
        <Panel title="Plants" action={<TextLink href="/plants">Plants</TextLink>}>
          <ul>
            {PLANTS.map((p) => {
              const out = day.hours.reduce((s, h) => s + (h.readings.find((r) => r.plant === p.name)?.kWh ?? 0), 0);
              return (
                <li key={p.name} className="border-t line first:border-t-0">
                  <Link href={`/plants#${p.name}`} className="-mx-2 grid h-14 grid-cols-[1fr_auto] items-center gap-3 rounded-[8px] px-2 transition-colors hover:bg-paper">
                    <span className="min-w-0">
                      <span className="block text-[14px]">
                        {p.name} <PlantTag simulated={p.simulated} />
                      </span>
                      <span className="block text-[12px] text-muted">
                        {p.tech === "wind" ? "Wind" : "Solar"}, {p.capacityKw.toLocaleString("en-US")} kW, {p.place}
                      </span>
                    </span>
                    <span className="num text-right text-[12px] text-ink-2">{kwh(out)} kWh today</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Panel>
        </div>
      </div>
    </>
  );
}
