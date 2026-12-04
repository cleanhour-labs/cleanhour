// The landing page shows the product at a glance; "Open the app" goes through sign-in.
// Figures come from the same data seam as the app.
import Link from "next/link";
import { getData } from "@/lib/data";
import { RULES, SIMULATED_NOTE } from "@/lib/config";
import { dayLong, hh, lagosOf } from "@/lib/time";
import { allHours, findHour, today } from "@/lib/view";
import type { Hour } from "@/lib/types";
import { Mark } from "@/components/mark";
import { SourcePill } from "@/components/source-pill";
import { DayPlay, type PlayHour } from "@/components/landing/day-play";
import { MeterOnView } from "@/components/landing/meter";
import { Reveal } from "@/components/landing/reveal";

const SUNRISE = 6 + 41 / 60; // Lagos, early December
const SUNSET = 18 + 39 / 60;
const OPEN_APP = "/login?next=/app";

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

export default async function Landing() {
  const data = await getData();
  const day = today(data);

  // The hour the flow follows: the roof's biggest sold hour, else any sold certificate.
  const sold = data.certificates.filter((c) => c.sale);
  const pick = [...sold].filter((c) => c.plant === "roof-lagos").sort((a, b) => b.kWh - a.kWh)[0] ?? sold[0];
  const pickHour = pick ? findHour(data, pick.hour) : undefined;
  const pickLagos = pick ? lagosOf(pick.hour) : undefined;
  const refusedHour = allHours(data).filter((h) => h.rejections.length).at(-1);
  const refused = refusedHour?.rejections[0];

  const steps = [
    {
      title: "Reading",
      figure: pick ? `${pick.kWh.toFixed(3)} kWh` : undefined,
      body: pick ? `${pick.plant} posts its meter reading to Hedera` : "Each plant posts its meter reading to Hedera",
      meta: pick ? `meter #${pick.meterSeq}` : undefined,
    },
    {
      title: "Certificate",
      figure: pick ? `#${pick.serial}` : undefined,
      body: "Minted once the reading fits the weather and the plant's capacity",
    },
    {
      title: "Offer",
      figure: pick?.offer ? `${pick.offer.priceUSD.toFixed(4)} USD` : undefined,
      body: `${RULES.usdPerMWh} USD per MWh, ×${RULES.scarceMultiplier} in a scarce hour`,
    },
    {
      title: "Decision",
      figure: pickHour ? `${pickHour.offers.length} ${pickHour.offers.length === 1 ? "offer" : "offers"}` : undefined,
      body: `The cheapest wins. Above ${RULES.approvalThresholdUSD.toFixed(2)} USD, a person signs`,
    },
    {
      title: "Sale",
      figure: pick?.sale ? `${pick.sale.priceUSD.toFixed(4)} USD` : undefined,
      body: "Certificate and payment in one transaction",
      href: pick ? `/login?next=/certificates/${pick.serial}` : undefined,
    },
  ];

  return (
    <div className="min-h-dvh bg-paper">
      <header className="mx-auto flex h-20 max-w-[1200px] items-center justify-between px-6 md:px-8">
        <Link href="/" className="flex items-center gap-3" aria-label="Cleanhour, home">
          <Mark size={32} />
          <span className="text-[18px] font-medium">Cleanhour</span>
        </Link>
        <nav className="flex items-center gap-6 text-[14px]">
          <a href="#how" className="hidden text-ink-2 transition-colors hover:text-ink sm:inline">
            How it works
          </a>
          <Link href={OPEN_APP} className="inline-flex h-9 items-center rounded-[8px] bg-ink px-4 font-medium text-paper transition-colors hover:bg-night">
            Open the app
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-[1200px] items-center gap-12 px-6 pt-8 pb-20 md:px-8 lg:min-h-[calc(100dvh-80px)] lg:grid-cols-[0.92fr_1.08fr] lg:gap-16 lg:pt-0 lg:pb-12">
          <div className="enter">
            <h1 className="text-[44px] leading-[1.04] font-medium tracking-[-0.03em] md:text-[64px] lg:text-[72px]">Clean power, counted by the hour</h1>
            <p className="mt-6 max-w-[34rem] text-[18px] leading-[30px] text-ink-2">
              A Lagos data centre&apos;s agent buys clean electricity certificates one hour at a time, on Hedera.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-6">
              <Link href={OPEN_APP} className="inline-flex h-12 items-center rounded-[10px] bg-ink px-5 text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
                Open the app
              </Link>
              <a href="#how" className="text-[15px] font-medium text-ink underline decoration-ink/30 underline-offset-4 transition-colors hover:decoration-ink">
                How an hour is decided
              </a>
            </div>
          </div>

          <div className="enter" style={{ animationDelay: "80ms" }}>
            <DayPlay dateLabel={dayLong(day.date)} hours={day.hours.map(toPlay)} sunrise={SUNRISE} sunset={SUNSET} capUSD={day.book.capUSD} />
            <p className="mt-3 text-[13px] text-muted">{data.source === "sample" ? "Sample data" : "Hedera testnet"}</p>
          </div>
        </section>

        <Reveal id="how" className="border-t line bg-surface">
          <div className="mx-auto max-w-[1200px] px-6 py-20 md:px-8 lg:py-28">
            <div className="max-w-[40rem]">
              <h2 className="text-[32px] leading-[1.1] font-medium tracking-[-0.02em] md:text-[44px]">How an hour is decided</h2>
              {pick && pickLagos ? (
                <p className="num mt-4 text-[13px] text-muted">
                  {dayLong(pickLagos.date)}, {hh(pickLagos.hour)}:00, {pick.plant}
                </p>
              ) : null}
            </div>

            <ol className="relative mt-14 grid gap-10 lg:grid-cols-5 lg:gap-6">
              <span className="flow-rail absolute top-0 bottom-0 left-[15px] w-px bg-ink/15 lg:top-[15px] lg:right-0 lg:bottom-auto lg:left-0 lg:h-px lg:w-auto" aria-hidden="true" />
              {steps.map((s, i) => (
                <li key={s.title} data-step className="relative pl-12 lg:pt-12 lg:pl-0" style={{ transitionDelay: `${i * 90}ms` }}>
                  <span className="num absolute top-0 left-0 grid size-8 place-items-center rounded-[8px] border line bg-surface text-[12px] text-ink-2">{i + 1}</span>
                  <h3 className="text-[15px] font-medium">{s.title}</h3>
                  {s.figure ? <MeterOnView value={s.figure} className="mt-2 text-[22px] leading-none font-medium text-ink" /> : null}
                  <p className="mt-3 text-[14px] leading-[22px] text-ink-2">{s.body}</p>
                  {s.meta ? <p className="num mt-2 text-[12px] text-muted">{s.meta}</p> : null}
                  {s.href ? (
                    <Link href={s.href} className="mt-3 inline-block text-[14px] font-medium underline decoration-ink/30 underline-offset-4 transition-colors hover:decoration-ink">
                      Open the trace
                    </Link>
                  ) : null}
                </li>
              ))}
            </ol>

            {refused && refusedHour ? (
              <div data-step className="mt-16 grid gap-6 border-t line pt-10 md:grid-cols-[1fr_1.2fr]" style={{ transitionDelay: `${steps.length * 90}ms` }}>
                <div>
                  <h3 className="text-[24px] leading-[1.2] font-medium tracking-[-0.01em]">{/GHI 0 W/.test(refused.reason) ? "Solar at night, refused" : "Out of physics, refused"}</h3>
                  <p className="num mt-2 text-[13px] text-muted">
                    {dayLong(refusedHour.date)}, {hh(refusedHour.lagos)}:00, {refused.plant}
                  </p>
                </div>
                <div>
                  <MeterOnView value={`${refused.kWh.toFixed(3)} kWh`} className="text-[40px] leading-none font-medium text-coral-text" />
                  <p className="num mt-3 text-[12px] leading-5 text-ink-2">{refused.reason}</p>
                </div>
              </div>
            ) : null}
          </div>
        </Reveal>

        <section className="mx-auto max-w-[1200px] px-6 py-20 md:px-8">
          <div className="grid items-end gap-8 md:grid-cols-[1fr_auto]">
            <div className="max-w-[36rem]">
              <h2 className="text-[28px] leading-[1.15] font-medium tracking-[-0.02em] md:text-[36px]">Every hour, on the record</h2>
            </div>
            <Link href={OPEN_APP} className="inline-flex h-12 w-fit items-center rounded-[10px] bg-ink px-5 text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
              Open the app
            </Link>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-4 gap-y-2 border-t line px-6 py-6 text-[13px] text-muted md:px-8">
        <SourcePill source={data.source} />
        <span>{SIMULATED_NOTE} Certificates are demo attestations, not registry certificates.</span>
        {data.notice ? <span className="w-full text-coral-text">{data.notice}</span> : null}
      </footer>
    </div>
  );
}
