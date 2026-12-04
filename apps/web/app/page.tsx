import Link from "next/link";
import { getData } from "@/lib/data";
import { SIMULATED_NOTE } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { allHours, pct, tally, today } from "@/lib/view";
import { Backdrop } from "@/components/shell";
import { HourCell } from "@/components/hour-grid";
import { Mark } from "@/components/mark";
import { SourcePill } from "@/components/source-pill";
import { ButtonLink } from "@/components/ui";

export default async function Landing() {
  const data = await getData();
  const day = today(data);
  const week = tally(allHours(data));
  const now = lagosOf(data.nowHour);
  const rejected = allHours(data).find((h) => h.rejections.length);
  return (
    <>
      <Backdrop />
      <div className="relative mx-auto max-w-[1200px] px-4 py-6 md:px-8">
        <header className="flex items-center justify-between">
          <span className="flex items-center gap-3">
            <Mark size={36} />
            <span className="font-display text-[20px] font-semibold">Cleanhour</span>
          </span>
          <Link href="/app" className="text-[14px] font-medium underline decoration-ink/30 underline-offset-4">
            Open the app
          </Link>
        </header>

        <main className="grid items-center gap-10 py-12 md:py-20 lg:grid-cols-[1fr_1.05fr]">
          <div>
            <h1 className="font-display text-[44px] leading-[1.02] font-semibold tracking-tight md:text-[64px]">Clean power, counted by the hour</h1>
            <p className="mt-5 max-w-[34rem] text-[17px] leading-7 text-ink-2">
              An agent buys electricity certificates for a Lagos data centre one hour at a time, on Hedera testnet. It checks every offer against the sun, the wind and the
              meter, and writes down why it bought, waited or said no.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <ButtonLink href="/hours">Open the hour grid</ButtonLink>
              {rejected ? (
                <Link href={`/hours?h=${rejected.id}`} className="text-[14px] font-medium text-ink-2 underline decoration-ink/30 underline-offset-4">
                  See a rejected offer
                </Link>
              ) : null}
            </div>
          </div>

          <section className="panel p-5 md:p-7" aria-label="Today at a glance">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[15px] font-medium">{dayShort(day.date)}, Lagos</h2>
              <span className="num text-[12px] text-muted">now {hh(now.hour)}:00</span>
            </div>
            <div className="mt-5 grid grid-cols-12 gap-1.5">
              {day.hours.map((h) => (
                <HourCell key={h.id} h={h} />
              ))}
            </div>
            <div className="num mt-2 flex justify-between text-[11px] text-muted">
              <span>00 to 11</span>
              <span>12 to 23</span>
            </div>
            <dl className="mt-6 grid grid-cols-2 gap-4 border-t line pt-5">
              <div>
                <dt className="text-[13px] text-ink-2">Hourly, this week</dt>
                <dd className="mt-1 font-display text-[36px] leading-none font-semibold">{pct(week.clean, week.decided)}%</dd>
              </div>
              <div>
                <dt className="text-[13px] text-ink-2">Clean hours</dt>
                <dd className="num mt-2 text-[20px]">
                  {week.clean} of {week.decided}
                </dd>
              </div>
            </dl>
            <p className="mt-5 text-[13px] leading-5 text-ink-2">
              Each square is one hour of the data centre&apos;s power. Green ones were covered by a certificate bought for that same hour.
            </p>
          </section>
        </main>

        <footer className="flex flex-wrap items-center gap-3 border-t line pt-5 pb-8 text-[13px] text-muted">
          <SourcePill source={data.source} />
          <span>{SIMULATED_NOTE}</span>
          {data.notice ? <span className="w-full text-coral-text">{data.notice}</span> : null}
        </footer>
      </div>
    </>
  );
}
