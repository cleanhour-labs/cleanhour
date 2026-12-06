// The landing page presents the product. Only "Open the app" leads to sign-in; everything else stays here.
// Figures come from the same data seam as the app.
import Link from "next/link";
import { getData } from "@/lib/data";
import { PLANTS, RULES, STORAGE } from "@/lib/config";
import { dayLong, hh, lagosOf } from "@/lib/time";
import { allHours, findHour, price, today, usd } from "@/lib/view";
import type { Certificate, DataSet, Day, Hour } from "@/lib/types";
import { Mark } from "@/components/mark";
import { SourcePill } from "@/components/source-pill";
import { DayPlay, type PlayHour } from "@/components/landing/day-play";
import { MeterOnView } from "@/components/landing/meter";
import { Reveal } from "@/components/landing/reveal";
import { Deck, LandingNav } from "@/components/landing/motion";
import { ThemeToggle } from "@/components/theme-toggle";

const SUNRISE = 6 + 41 / 60; // Lagos, early December
const SUNSET = 18 + 39 / 60;
const OPEN_APP = "/login?next=/app";
const BUILT_ON = ["Hedera", "ENS", "Open-Meteo", "DeyeCloud", "viem"];
const WRAP = "mx-auto max-w-[1200px] px-6 md:px-8";

function toPlay(h: Hour): PlayHour {
  const d = h.decision;
  const plant = d.kind === "buy" || d.kind === "waiting" ? d.plant : undefined;
  const outcome =
    h.state === "real" || h.state === "bought"
      ? "bought"
      : d.kind === "buy" && d.partial
        ? "partly covered"
        : h.state === "waiting"
          ? "awaiting signature"
          : d.kind === "dirty" && d.overBudget
            ? "over budget"
            : "not covered";
  return {
    id: h.id,
    lagos: h.lagos,
    state: h.state,
    isNow: h.isNow,
    plant,
    kWh: d.kind === "buy" || d.kind === "waiting" ? d.kWh : undefined,
    priceUSD: d.kind === "buy" || d.kind === "waiting" ? d.priceUSD : undefined,
    outcome,
  };
}

/** The hour the trace follows: the newest sold certificate inside the window, the roof's first. */
function pickTrace(data: DataSet): Certificate | undefined {
  const newest = (xs: Certificate[]) => [...xs].sort((a, b) => b.hour.localeCompare(a.hour) || b.serial - a.serial)[0];
  const sold = data.certificates.filter((c) => c.sale && c.offer);
  const inWindow = sold.filter((c) => findHour(data, c.hour));
  return newest(inWindow.filter((c) => c.plant === "roof-lagos")) ?? newest(inWindow) ?? newest(sold);
}

/** The day the chart shows: today once it has a morning behind it, otherwise the day before. */
function chartDay(data: DataSet): Day {
  const t = today(data);
  const decided = t.hours.filter((h) => h.state !== "future").length;
  return decided >= 12 || data.days.length < 2 ? t : data.days[data.days.length - 2];
}

const shortTx = (tx: string) => (tx.length > 22 ? `${tx.slice(0, 20)}…` : tx);

export default async function Landing() {
  const data = await getData();
  const day = today(data);

  const pick = pickTrace(data);
  const pickHour = pick ? findHour(data, pick.hour) : undefined;
  const pickLagos = pick ? lagosOf(pick.hour) : undefined;
  const plant = pick ? PLANTS.find((p) => p.name === pick.plant) : undefined;
  const steps = [
    {
      title: "Reading",
      body: `${pick?.plant ?? "Each plant"} posts the hour’s reading to its meter topic`,
      meta: pick ? `meter message ${pick.meterSeq}` : undefined,
      figure: pick ? `${pick.kWh.toFixed(3)} kWh` : undefined,
    },
    {
      title: "Certificate",
      body: `The issuer checks it against the weather and ${plant ? `the plant’s ${plant.capacityKw.toLocaleString("en-US")} kW` : "the plant’s capacity"}, then mints it`,
      meta: pick ? `serial ${pick.serial}` : undefined,
      figure: pick ? `#${pick.serial}` : undefined,
    },
    {
      title: "Offer",
      body: `Priced at ${RULES.usdPerMWh} USD per MWh, ×${RULES.scarceMultiplier} when the hour is scarce`,
      meta: pick?.offer ? (pick.offer.rule === "storage" ? "stored energy" : `${pick.offer.rule} hour`) : undefined,
      figure: pick?.offer ? `${price(pick.offer.priceUSD)} USD` : undefined,
    },
    {
      title: "Decision",
      body: `The buyer takes the cheapest offer. Above ${RULES.approvalThresholdUSD.toFixed(2)} USD, a person signs`,
      meta: pickHour ? `cheapest of ${pickHour.offers.length} ${pickHour.offers.length === 1 ? "offer" : "offers"}` : undefined,
      figure: pick?.sale ? (pick.sale.viaSchedule ? "Signed" : "Bought") : undefined,
    },
    {
      title: "Sale",
      body: "Certificate and payment move in one transaction",
      meta: pick?.sale ? `transaction ${shortTx(pick.sale.tx)}` : undefined,
      figure: pick?.sale ? `${price(pick.sale.priceUSD)} USD` : undefined,
    },
  ];

  // The day chart: each hour's load against what certificates covered, by source.
  const cd = chartDay(data);
  const bars = cd.hours.map((h) => {
    const d = h.decision;
    const bought = d.kind === "buy" || d.kind === "waiting" ? d.kWh : 0;
    const total = h.load?.kWh ?? bought;
    const covered = Math.min(total, h.load ? h.load.covered : bought);
    return { h, total, covered };
  });
  const max = Math.max(1, ...bars.map((b) => b.total));
  const decided = cd.hours.filter((h) => h.state !== "future");
  const clean = decided.filter((h) => h.state === "real" || h.state === "bought").length;
  const signed = cd.hours.filter((h) => h.decision.kind === "buy" && h.decision.approved).length;
  // The same sum as the day card above: certificates bought that day, not the buyer's fees.
  const spent = cd.hours.reduce((s, h) => s + ((h.state === "real" || h.state === "bought") && h.decision.kind === "buy" ? h.decision.priceUSD : 0), 0);

  const refusedHour = allHours(data).filter((h) => h.rejections.length).at(-1);
  const refused = refusedHour?.rejections[0];
  const ghi = refused ? /GHI ([\d.]+) W\/m2/.exec(refused.reason)?.[1] : undefined;
  const limit = refused ? /limit ([\d.]+) kW/.exec(refused.reason)?.[1] : undefined;

  const sources = [
    ...PLANTS.map((p) => ({ name: p.name, kind: p.tech === "solar" ? (p.simulated ? "Solar farm" : "Rooftop solar") : "Wind farm", size: `${p.capacityKw.toLocaleString("en-US")} kW`, place: p.place, live: !p.simulated })),
    { name: STORAGE.ens, kind: "Battery storage", size: `${STORAGE.capacityKwh} kWh`, place: STORAGE.place, live: false },
  ];
  const ensRoot = data.ids?.ens?.root;

  return (
    <div className="min-h-dvh bg-paper">
      <LandingNav>
        <div className={`${WRAP} flex h-[72px] items-center justify-between`}>
          <Link href="/" className="flex items-center gap-3" aria-label="Cleanhour, home">
            <Mark size={32} />
            <span className="text-[18px] font-medium">Cleanhour</span>
          </Link>
          <nav className="flex items-center gap-7 text-[14px]">
            <a href="#how" className="hidden text-ink-2 transition-colors hover:text-ink sm:inline">
              How it works
            </a>
            <a href="#plants" className="hidden text-ink-2 transition-colors hover:text-ink sm:inline">
              Plants
            </a>
            <ThemeToggle />
            <Link href={OPEN_APP} className="inline-flex h-9 items-center rounded-[8px] bg-ink px-4 font-medium text-paper transition-colors hover:bg-night">
              Open the app
            </Link>
          </nav>
        </div>
      </LandingNav>

      <main>
        <section className={`${WRAP} grid items-center gap-12 pt-10 pb-20 lg:min-h-[calc(100dvh-72px)] lg:grid-cols-[minmax(0,540px)_minmax(0,1fr)] lg:gap-16 lg:pt-0 lg:pb-16`}>
          <div>
            <h1 className="enter text-[44px] leading-[1.04] font-medium tracking-[-0.03em] text-balance md:text-[56px]">Clean power, counted by the hour</h1>
            <p className="enter mt-6 max-w-[30rem] text-[18px] leading-[30px] text-ink-2" style={{ animationDelay: "60ms" }}>
              A Lagos data centre&apos;s agent buys clean electricity certificates one hour at a time, on Hedera.
            </p>
            <div className="enter mt-9 flex flex-wrap items-center gap-6" style={{ animationDelay: "120ms" }}>
              <Link href={OPEN_APP} className="inline-flex h-12 items-center rounded-[10px] bg-ink px-5 text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
                Open the app
              </Link>
              <a href="#how" className="text-[15px] font-medium text-ink underline decoration-ink/30 underline-offset-4 transition-colors hover:decoration-ink">
                How an hour is decided
              </a>
            </div>
          </div>
          <div className="enter" style={{ animationDelay: "180ms" }}>
            <DayPlay dateLabel={dayLong(day.date)} hours={day.hours.map(toPlay)} sunrise={SUNRISE} sunset={SUNSET} capUSD={day.book.capUSD} />
          </div>
        </section>

        <section className="border-t line py-12" aria-labelledby="built-on">
          <h2 id="built-on" className="text-center text-[14px] text-ink-2">
            Built on
          </h2>
          <div className="drift mx-auto mt-6 max-w-[880px]">
            <ul className="drift-track">
              {[0, 1].map((copy) =>
                BUILT_ON.map((n) => (
                  <li key={`${copy}-${n}`} className={`px-8 text-[22px] font-medium tracking-[-0.01em] text-ink-2 ${copy ? "drift-copy" : ""}`} aria-hidden={copy ? true : undefined}>
                    {n}
                  </li>
                )),
              )}
            </ul>
          </div>
        </section>

        <Deck className={`${WRAP} pt-8 pb-12`}>
          <div id="how" className="scroll-mt-24" />

          <section className="dcard mb-6 grid gap-10 rounded-[32px] bg-sunk p-6 md:p-12 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]" aria-labelledby="how-title">
            <div>
              <h2 id="how-title" className="text-[34px] leading-[1.08] font-medium tracking-[-0.02em] md:text-[40px]">
                How an hour is decided
              </h2>
              <p className="mt-5 text-[16px] leading-[27px] text-ink-2">One hour, from meter reading to sale. Each step is a message or a transaction on Hedera.</p>
              {pick && pickLagos ? (
                <p className="num mt-6 inline-flex items-center gap-2 text-[13px] text-ink-2">
                  <span className="size-2 rounded-full bg-green" aria-hidden="true" />
                  {dayLong(pickLagos.date)}, {hh(pickLagos.hour)}:00 · {pick.plant}
                </p>
              ) : null}
            </div>
            <Reveal className="rounded-[var(--radius-panel)] border line bg-surface px-5 py-2 md:px-8">
              <ol>
                {steps.map((s, i) => {
                  const last = i === steps.length - 1;
                  return (
                    <li key={s.title} data-step className="grid grid-cols-[12px_minmax(0,1fr)] gap-x-5" style={{ transitionDelay: `${i * 90}ms` }}>
                      <span className="relative flex flex-col items-center pt-[26px]" aria-hidden="true">
                        <span className={`size-[11px] shrink-0 rounded-full ${last ? "bg-green" : "border-[1.5px] border-ink/50 bg-surface"}`} />
                        {!last ? <span className="w-px flex-1 bg-ink/15" /> : null}
                      </span>
                      <div className={`flex flex-col gap-2 py-5 sm:flex-row sm:items-start sm:justify-between sm:gap-6 ${last ? "" : "border-b line"}`}>
                        <div className="min-w-0">
                          <h3 className="text-[16px] font-medium">{s.title}</h3>
                          <p className="mt-1 text-[14px] leading-[22px] text-ink-2">{s.body}</p>
                          {s.meta ? <p className="num mt-1 truncate text-[12px] text-muted">{s.meta}</p> : null}
                        </div>
                        {s.figure ? <p className={`num shrink-0 text-[17px] font-medium ${last ? "text-green" : ""}`}>{s.figure}</p> : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </Reveal>
          </section>

          <section className="dcard mb-6 rounded-[32px] bg-sunk p-6 md:p-12" aria-labelledby="day-title">
            <div className="grid gap-6 lg:grid-cols-2 lg:items-end">
              <h2 id="day-title" className="text-[34px] leading-[1.08] font-medium tracking-[-0.02em] md:text-[40px]">
                A day, hour by hour
              </h2>
              <p className="text-[16px] leading-[27px] text-ink-2">Each hour the buyer compares the data centre&apos;s load with the clean supply on offer and buys within a daily budget in naira. Hours it cannot cover are marked.</p>
            </div>
            <Reveal className="mt-8 rounded-[var(--radius-panel)] border line bg-surface p-5 md:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[14px] font-medium">{dayLong(cd.date)}, Lagos</p>
                <ul className="flex flex-wrap gap-4 text-[12px] text-ink-2">
                  <li className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-green" aria-hidden="true" />Own plants</li>
                  <li className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-leaf" aria-hidden="true" />Bought</li>
                  <li className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-coral-wash" aria-hidden="true" />Not covered</li>
                </ul>
              </div>
              <div className="relative mt-5 h-[200px] border-b border-ink/15" role="img" aria-label={`${clean} of ${decided.length} decided hours covered by clean certificates on ${dayLong(cd.date)}`}>
                <span className="num absolute top-0 left-0 -translate-y-1/2 bg-surface pr-2 text-[11px] text-muted">{Math.round(max).toLocaleString("en-US")} kWh</span>
                <span className="absolute inset-x-0 top-0 border-t border-ink/[0.06]" aria-hidden="true" />
                <span className="absolute inset-x-0 top-1/2 border-t border-ink/[0.06]" aria-hidden="true" />
                <div className="absolute inset-0 flex items-end gap-[3px] pt-3 md:gap-2">
                  {bars.map(({ h, total, covered }, i) => {
                    const height = h.state === "future" ? 0 : total > 0 ? (total / max) * 100 : h.state === "dirty" ? 4 : 0;
                    const share = total > 0 ? (covered / total) * 100 : 0;
                    return (
                      <div key={h.id} className="relative flex h-full flex-1 items-end" title={`${hh(h.lagos)}:00`}>
                        {height > 0 ? (
                          <div data-bar className="flex w-full flex-col-reverse overflow-hidden rounded-t-[4px] bg-coral-wash" style={{ height: `${height}%`, transitionDelay: `${i * 25}ms` }}>
                            <div className={h.state === "real" ? "bg-green" : h.state === "waiting" ? "bg-green-wash" : "bg-leaf"} style={{ height: `${share}%` }} />
                          </div>
                        ) : (
                          <div className="h-px w-full bg-ink/10" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="num mt-2 flex justify-between text-[11px] text-muted">
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:00</span>
              </div>
            </Reveal>
            <dl className="mt-8 grid gap-6 sm:grid-cols-3">
              {[
                ["Clean hours", String(clean), `of ${decided.length}`],
                ["Spent, USD", usd(spent, 4), `of ${usd(cd.book.capUSD)} cap`],
                ["Signed by a person", String(signed), `above ${RULES.approvalThresholdUSD.toFixed(2)} USD`],
              ].map(([label, fig, of]) => (
                <div key={label} className="border-t border-ink/10 pt-4">
                  <dt className="text-[13px] text-muted">{label}</dt>
                  <dd className="mt-1 flex items-baseline gap-2">
                    <MeterOnView value={fig} className="text-[30px] leading-none font-medium" />
                    <span className="num text-[13px] text-muted">{of}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {refused && refusedHour ? (
            <section className="dcard mb-6 grid gap-10 rounded-[32px] bg-sunk p-6 md:p-12 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-center" aria-labelledby="refused-title">
              <div>
                <h2 id="refused-title" className="text-[34px] leading-[1.08] font-medium tracking-[-0.02em] md:text-[40px]">
                  What gets refused
                </h2>
                <p className="mt-5 text-[16px] leading-[27px] text-ink-2">The issuer checks each reading against the weather at the site and the plant&apos;s capacity. A reading above that limit gets no certificate.</p>
              </div>
              <div className="rounded-[var(--radius-panel)] border line bg-surface px-5 py-2 md:px-8">
                <dl>
                  {[
                    ["Plant", refused.plant],
                    ["Hour", `${dayLong(refusedHour.date)}, ${hh(refusedHour.lagos)}:00`],
                    ...(ghi ? [["Sun at the site", `GHI ${ghi} W/m²`]] : []),
                    ...(limit ? [["Most it could make", `${limit} kWh`]] : []),
                    ["Claimed", `${refused.kWh.toFixed(3)} kWh`],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-6 border-b line py-4">
                      <dt className="text-[14px] text-ink-2">{k}</dt>
                      <dd className="num text-[15px]">{v}</dd>
                    </div>
                  ))}
                </dl>
                {!ghi || !limit ? <p className="num border-b line py-4 text-[12px] leading-5 text-ink-2">{refused.reason}</p> : null}
                <p className="flex items-center gap-2.5 py-5 text-[15px] font-medium text-coral-text">
                  <span className="size-2 rounded-full bg-coral" aria-hidden="true" />
                  Refused. No certificate was minted for this hour.
                </p>
              </div>
            </section>
          ) : null}

          <section id="plants" className="dcard mb-6 scroll-mt-24 rounded-[32px] bg-sunk p-6 md:p-12" aria-labelledby="plants-title">
            <h2 id="plants-title" className="text-[34px] leading-[1.08] font-medium tracking-[-0.02em] md:text-[40px]">
              The plants
            </h2>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {sources.map((s) => (
                <li key={s.name} className="flex flex-col rounded-[var(--radius-panel)] border line bg-surface p-5">
                  <p className="flex items-center gap-2 text-[12px] text-ink-2">
                    <span className={`size-1.5 rounded-full ${s.live ? "bg-green" : "bg-sun"}`} aria-hidden="true" />
                    {s.live ? "Live meter" : "Simulated"}
                  </p>
                  <p className="num mt-5 text-[15px] font-medium">{s.name}</p>
                  <p className="mt-1 text-[14px] text-ink-2">
                    {s.kind}, {s.place}
                  </p>
                  <p className="num mt-6 text-[26px] leading-none font-medium">{s.size}</p>
                </li>
              ))}
            </ul>
          </section>
        </Deck>

        <section className={`${WRAP} pb-24`}>
          <div className="flex flex-col items-start justify-between gap-8 rounded-[20px] bg-ink p-8 md:flex-row md:items-center md:p-14">
            <div>
              <h2 className="text-[32px] leading-[1.1] font-medium tracking-[-0.02em] text-paper md:text-[40px]">Every hour, on the record</h2>
              <p className="mt-3 text-[16px] leading-[26px] text-paper/70">Today&apos;s hours, the buyer&apos;s decisions and each certificate.</p>
            </div>
            <Link href={OPEN_APP} className="inline-flex h-12 shrink-0 items-center rounded-[10px] bg-paper px-5 text-[15px] font-medium text-ink transition-[background-color,transform] hover:bg-surface active:scale-[0.98]">
              Open the app
            </Link>
          </div>
        </section>
      </main>

      <footer className={`${WRAP} flex flex-wrap items-center gap-x-5 gap-y-2 border-t line py-6 text-[13px] text-muted`}>
        <SourcePill source={data.source} />
        <span>Cleanhour{ensRoot ? ` · ${ensRoot}` : ""}</span>
        <Link href="/privacy" className="hover:text-ink">
          Privacy
        </Link>
        {data.notice ? <span className="w-full text-coral-text">{data.notice}</span> : null}
      </footer>
    </div>
  );
}
