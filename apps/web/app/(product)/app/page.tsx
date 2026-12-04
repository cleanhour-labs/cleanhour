import type { Metadata } from "next";
import Link from "next/link";
import { Sun, Wind } from "lucide-react";
import { getData } from "@/lib/data";
import { PLANTS } from "@/lib/config";
import { dayLong, dayShort, hh, lagosOf } from "@/lib/time";
import { allHours, kwh, kwhBought, pct, tally, today, usd } from "@/lib/view";
import { DayDial } from "@/components/day-dial";
import { DecisionRow, decisionLine, decisionTitle } from "@/components/decision-row";
import { GridKey, WeekGrid } from "@/components/hour-grid";
import { SourcePill } from "@/components/source-pill";
import { ButtonLink, Chip, Panel, PageTitle, PlantTag, QuietLink, Tile } from "@/components/ui";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage() {
  const data = await getData();
  const day = today(data);
  const week = tally(allHours(data));
  const t = tally(day.hours);
  const now = lagosOf(data.nowHour);
  const decided = day.hours.filter((h) => h.state !== "future");
  const last = decided.at(-1);
  const waiting = allHours(data).filter((h) => h.decision.kind === "waiting");
  const refused = allHours(data)
    .filter((h) => h.decision.kind === "dirty" && h.decision.refusedPriceUSD !== undefined)
    .at(-1);
  const spentPct = pct(day.book.purchasesUSD, day.book.capUSD);
  const certs = data.certificates.filter((c) => c.sale).length;

  return (
    <>
      <PageTitle
        title="Overview"
        sub={`${dayLong(day.date)}, ${hh(now.hour)}:00 Lagos · week from ${dayShort(data.days[0].date)}`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <SourcePill source={data.source} />
            <ButtonLink href="/hours" variant="quiet">Open Hours</ButtonLink>
            {waiting.length ? <ButtonLink href="/controls">Review and sign</ButtonLink> : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
        <Tile tone="ink" label="Hourly matching, this week" figure={`${pct(week.clean, week.decided)}%`} chip={<Chip tone="onInk">{week.clean} of {week.decided} hours</Chip>} href="/hours" linkText="Open Hours" />
        <Tile tone="surface" label="Clean energy bought" figure={kwh(kwhBought(allHours(data)))} unit="kWh" chip={<Chip tone="green">{certs} certificates</Chip>} href="/certificates" linkText="Trace a certificate" />
        <Tile tone="sunk" label="Spent today" figure={usd(day.book.purchasesUSD)} unit="USD" chip={<Chip>{spentPct}% of {usd(day.book.capUSD)} cap</Chip>} href="/controls" linkText="Open controls">
          <Ring value={spentPct} />
        </Tile>
        <Tile tone="well" label="Dirty hours, this week" figure={String(week.dirty)} chip={<Chip tone="coral">{pct(week.dirty, week.decided)}% of the week</Chip>} href="/decisions" linkText="Open decisions" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.55fr_1fr]">
        <section className="rounded-[var(--radius-panel)] bg-ink p-5 text-paper md:p-7">
          <div className="grid items-center gap-6 md:grid-cols-[1.1fr_1fr]">
            <DayDial hours={day.hours} nowLagos={now.date === day.date ? now.hour : null} />
            {last ? (
              <div>
                <p className="num text-[12px] text-paper/60">Latest decision · {dayShort(day.date)}</p>
                <h2 className="mt-2 flex flex-wrap items-center gap-3 font-display text-[26px] leading-tight font-semibold">
                  Hour {hh(last.lagos)}:00
                  <Chip tone={last.state === "dirty" ? "coral" : last.state === "waiting" ? "onInk" : "green"}>{decisionTitle(last)}</Chip>
                </h2>
                <p className="mt-3 text-[15px] leading-6 text-paper/80">{decisionLine(last)}</p>
                <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-paper/10 pt-4 text-[13px]">
                  <Fact k="Offers that hour" v={String(last.offers.length)} />
                  <Fact k="Left today" v={`${usd(day.book.remainingUSD)} USD`} warn={day.book.remainingUSD < 1} />
                  <Fact k="Clean today" v={`${t.clean} of ${t.decided} h`} />
                  <Fact k="Naira budget" v={`₦${day.book.budgetNGN.toLocaleString("en-US")}`} />
                </dl>
                <Link href={`/hours?h=${last.id}`} className="mt-5 inline-block text-[14px] font-medium underline decoration-paper/40 underline-offset-4">
                  Open the hour
                </Link>
              </div>
            ) : (
              <p className="text-paper/70">No hour has ended yet today.</p>
            )}
          </div>
        </section>

        <Panel title="Needs you" action={<span className="num text-[12px] text-muted">{waiting.length + (refused ? 1 : 0)}</span>}>
          <ul className="space-y-3">
            {waiting.map((h) =>
              h.decision.kind === "waiting" ? (
                <li key={h.id} className="rounded-2xl bg-paper p-4">
                  <p className="flex items-center gap-2 text-[15px] font-medium">
                    <span className="cell cell-waiting size-4" aria-hidden="true" /> Sign the {hh(h.lagos)}:00 buy
                  </p>
                  <p className="num mt-1 text-[12px] leading-5 text-ink-2">
                    {h.decision.plant} · {kwh(h.decision.kWh)} kWh · {usd(h.decision.priceUSD, 4)} USD, above the 1.00 cap
                  </p>
                  <div className="mt-3">
                    <ButtonLink href="/controls">Review and sign</ButtonLink>
                  </div>
                </li>
              ) : null,
            )}
            {refused && refused.decision.kind === "dirty" ? (
              <li className="rounded-2xl bg-paper p-4">
                <p className="flex items-center gap-2 text-[15px] font-medium">
                  <span className="cell cell-dirty size-4" aria-hidden="true" /> {dayShort(refused.date)}, {hh(refused.lagos)}:00 buy refused
                </p>
                <p className="num mt-1 text-[12px] leading-5 text-ink-2">
                  {usd(refused.decision.refusedPriceUSD ?? 0, 4)} USD asked, more than that day&apos;s budget had left
                </p>
                <div className="mt-3">
                  <ButtonLink href="/controls" variant="quiet">Open controls</ButtonLink>
                </div>
              </li>
            ) : null}
            {!waiting.length && !refused ? <li className="text-[14px] text-ink-2">Nothing waits for you.</li> : null}
          </ul>
        </Panel>
      </div>

      <Panel className="mt-4" title="Every hour this week" action={<QuietLink href="/hours">Open Hours</QuietLink>}>
        <WeekGrid days={data.days} />
        <div className="mt-5 border-t line pt-4">
          <GridKey counts={{ real: week.real, bought: week.bought, waiting: week.waiting, dirty: week.dirty, future: week.future }} />
          <p className="mt-3 text-[13px] text-muted">The outlined square is now. Select any hour to see its offers, the decision and the certificate.</p>
        </div>
      </Panel>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.55fr_1fr]">
        <Panel title="Decisions today" action={<QuietLink href="/decisions">All decisions</QuietLink>}>
          <ul>
            {[...decided].reverse().slice(0, 7).map((h) => (
              <DecisionRow key={h.id} h={h} />
            ))}
          </ul>
        </Panel>
        <Panel title="Plants" action={<QuietLink href="/plants">Plants</QuietLink>}>
          <ul>
            {PLANTS.map((p) => {
              const out = day.hours.reduce((s, h) => s + (h.readings.find((r) => r.plant === p.name)?.kWh ?? 0), 0);
              const Icon = p.tech === "wind" ? Wind : Sun;
              return (
                <li key={p.name} className="flex items-center gap-3 border-t line py-3 first:border-t-0">
                  <span className="grid size-9 place-items-center rounded-full bg-paper text-ink-2">
                    <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link href={`/plants#${p.name}`} className="block text-[15px] font-medium">{p.name}</Link>
                    <span className="num block text-[12px] text-muted">
                      {p.capacityKw.toLocaleString("en-US")} kW · {p.place} · {kwh(out)} kWh today
                    </span>
                  </span>
                  <PlantTag simulated={p.simulated} />
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
    </>
  );
}

function Fact({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-paper/60">{k}</dt>
      <dd className={`num mt-1 text-[15px] ${warn ? "text-[#ff8a66]" : ""}`}>{v}</dd>
    </div>
  );
}

function Ring({ value }: { value: number }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" className="shrink-0">
      <circle cx="28" cy="28" r={r} fill="none" stroke="rgb(21 22 26 / 0.1)" strokeWidth="5" />
      <circle cx="28" cy="28" r={r} fill="none" stroke="#15161a" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.min(value, 100) / 100) * c} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="32" textAnchor="middle" fontSize="11" className="num" fill="#15161a">
        {value}%
      </text>
    </svg>
  );
}
