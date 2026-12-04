// The landing page is an ad for the product, not part of the app: one look at what the agent does,
// then "Open the app" goes through sign-in. Every figure comes from the same data seam as the app
// and says whether it is sample data or Hedera testnet.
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
    h.state === "real"
      ? "bought from the roof"
      : h.state === "bought"
        ? `bought from ${plant}`
        : h.state === "waiting"
          ? "waits for your signature"
          : d.kind === "dirty" && d.refusedPriceUSD !== undefined
            ? "refused, over budget"
            : "no clean offer, dirty";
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
      n: "1",
      title: "Reading",
      figure: pick ? `${pick.kWh.toFixed(3)} kWh` : undefined,
      body: pick && pickLagos ? `${pick.plant} posts what its meter measured from ${hh(pickLagos.hour)}:00 to ${hh((pickLagos.hour + 1) % 24)}:00 to its own topic on Hedera.` : "The seller posts each plant's hourly meter reading to that plant's topic on Hedera.",
      meta: pick ? `meter message ${pick.meterSeq}` : "one message per plant per hour",
    },
    {
      n: "2",
      title: "Physics check",
      figure: pick ? `#${pick.serial}` : undefined,
      body: "The issuer reads it back and checks it against the sunlight or wind it measured itself. Only then does it mint one certificate.",
      meta: "average kW within capacity × sunlight × 1.3",
    },
    {
      n: "3",
      title: "Offer",
      figure: pick?.offer ? `${pick.offer.priceUSD.toFixed(4)} USD` : undefined,
      body: `The seller offers it at ${RULES.usdPerMWh} USD per MWh, or ${RULES.scarceMultiplier} times that when the hour is scarce for that plant.`,
      meta: pick?.offer ? `${pick.offer.rule === "scarce" ? "scarce hour" : "normal hour"}, expires in 24 h` : "spot offers only",
    },
    {
      n: "4",
      title: "Decision",
      figure: pickHour ? `${pickHour.offers.length} offers` : undefined,
      body: `The buyer takes the cheapest offer for the hour. Up to ${RULES.approvalThresholdUSD.toFixed(2)} USD it pays on its own; above that it waits for a person to sign.`,
      meta: pickHour && pickHour.decision.kind === "buy" ? pickHour.decision.why : "one naira budget per day",
    },
    {
      n: "5",
      title: "Sale on record",
      figure: pick?.sale ? `${pick.sale.priceUSD.toFixed(4)} USD` : undefined,
      body: "Certificate and payment move in one Hedera transaction, and every step above opens on its own in the certificate's trace.",
      meta: pick ? `certificate #${pick.serial}` : "one transaction",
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
              An agent buys electricity certificates for a Lagos data centre one hour at a time, on Hedera testnet. It checks every offer against the sun, the wind and the meter,
              and writes down why it bought, waited or said no.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-6">
              <Link href={OPEN_APP} className="inline-flex h-12 items-center rounded-[10px] bg-ink px-5 text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
                Open the app
              </Link>
              <a href="#how" className="text-[15px] font-medium text-ink underline decoration-ink/30 underline-offset-4 transition-colors hover:decoration-ink">
                See how an hour is decided
              </a>
            </div>
          </div>

          <div className="enter" style={{ animationDelay: "80ms" }}>
            <DayPlay dateLabel={dayLong(day.date)} hours={day.hours.map(toPlay)} sunrise={SUNRISE} sunset={SUNSET} capUSD={day.book.capUSD} />
            <p className="mt-3 text-[13px] text-muted">{data.source === "sample" ? "Built from sample data by the agents' own rules" : "Read from Hedera testnet just now"}</p>
          </div>
        </section>

        <Reveal id="how" className="border-t line bg-surface">
          <div className="mx-auto max-w-[1200px] px-6 py-20 md:px-8 lg:py-28">
            <div className="max-w-[40rem]">
              <h2 className="text-[32px] leading-[1.1] font-medium tracking-[-0.02em] md:text-[44px]">How one hour is decided</h2>
              <p className="mt-4 text-[17px] leading-7 text-ink-2">
                {pick && pickLagos
                  ? `Follow ${hh(pickLagos.hour)}:00 on ${dayLong(pickLagos.date)} from the roof's meter to the sale. Each step is a message or a transaction anyone can open.`
                  : "From the meter to the sale, each step is a message or a transaction anyone can open."}
              </p>
            </div>

            <ol className="relative mt-14 grid gap-10 lg:grid-cols-5 lg:gap-6">
              <span className="flow-rail absolute top-0 bottom-0 left-[15px] w-px bg-ink/15 lg:top-[15px] lg:right-0 lg:bottom-auto lg:left-0 lg:h-px lg:w-auto" aria-hidden="true" />
              {steps.map((s, i) => (
                <li key={s.n} data-step className="relative pl-12 lg:pt-12 lg:pl-0" style={{ transitionDelay: `${i * 90}ms` }}>
                  <span className="num absolute top-0 left-0 grid size-8 place-items-center rounded-full border line bg-surface text-[13px] text-ink-2">{s.n}</span>
                  <h3 className="text-[15px] font-medium">{s.title}</h3>
                  {s.figure ? <MeterOnView value={s.figure} className="mt-2 text-[22px] leading-none font-medium text-ink" /> : null}
                  <p className="mt-3 text-[14px] leading-[22px] text-ink-2">{s.body}</p>
                  <p className="num mt-3 text-[12px] leading-4 text-muted">{s.meta}</p>
                  {s.href ? (
                    <Link href={s.href} className="mt-3 inline-block text-[14px] font-medium underline decoration-ink/30 underline-offset-4 transition-colors hover:decoration-ink">
                      Open the trace
                    </Link>
                  ) : null}
                </li>
              ))}
            </ol>

            {refused && refusedHour ? (
              <div data-step className="mt-16 grid gap-6 rounded-[16px] bg-coral-wash p-6 md:grid-cols-[1fr_1.2fr] md:p-8" style={{ transitionDelay: `${steps.length * 90}ms` }}>
                <div>
                  <p className="text-[13px] text-coral-text">
                    {hh(refusedHour.lagos)}:00, {dayLong(refusedHour.date)}
                  </p>
                  <h3 className="mt-2 text-[24px] leading-[1.15] font-medium tracking-[-0.01em]">The same check refuses what physics can&apos;t explain</h3>
                  <p className="mt-3 text-[15px] leading-6 text-ink-2">
                    {/GHI 0 W/.test(refused.reason) ? `${refused.plant} claimed output with the sun down.` : `${refused.plant} claimed output the issuer could not match to the weather.`} The
                    issuer refused to mint, kept the fee, and wrote down why.
                  </p>
                </div>
                <div className="self-end">
                  <MeterOnView value={`${refused.kWh.toFixed(3)} kWh`} className="text-[40px] leading-none font-medium text-coral-text" />
                  <p className="num mt-4 rounded-[10px] border border-coral-text/15 bg-paper/70 p-4 text-[13px] leading-5 text-ink">{refused.reason}</p>
                </div>
              </div>
            ) : null}
          </div>
        </Reveal>

        <section className="mx-auto max-w-[1200px] px-6 py-20 md:px-8">
          <div className="grid items-end gap-8 md:grid-cols-[1fr_auto]">
            <div className="max-w-[36rem]">
              <h2 className="text-[28px] leading-[1.15] font-medium tracking-[-0.02em] md:text-[36px]">Every hour, on the record</h2>
              <p className="mt-3 text-[16px] leading-[26px] text-ink-2">Sign in to see the week hour by hour, the decisions and their reasons, the budget, and any large buy waiting for your signature.</p>
            </div>
            <Link href={OPEN_APP} className="inline-flex h-12 w-fit items-center rounded-[10px] bg-ink px-5 text-[15px] font-medium text-paper transition-[background-color,transform] hover:bg-night active:scale-[0.98]">
              Open the app
            </Link>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-4 gap-y-2 border-t line px-6 py-6 text-[13px] text-muted md:px-8">
        <SourcePill source={data.source} />
        <span>{SIMULATED_NOTE}</span>
        <span>Certificates are demo attestations, not accredited registry certificates.</span>
        {data.notice ? <span className="w-full text-coral-text">{data.notice}</span> : null}
      </footer>
    </div>
  );
}
