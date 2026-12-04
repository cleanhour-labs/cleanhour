import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, Circle } from "lucide-react";
import { getData } from "@/lib/data";
import { plantByName } from "@/lib/config";
import { dayLong, hourRange, lagosClock, lagosOf } from "@/lib/time";
import { kwh, usd } from "@/lib/view";
import { SourcePill } from "@/components/source-pill";
import { ButtonLink, LedgerId, PageTitle, PlantTag } from "@/components/ui";

export async function generateMetadata({ params }: { params: Promise<{ serial: string }> }): Promise<Metadata> {
  return { title: `Certificate ${(await params).serial}` };
}

export default async function CertificatePage({ params }: { params: Promise<{ serial: string }> }) {
  const serial = Number((await params).serial);
  const data = await getData();
  const c = data.certificates.find((x) => x.serial === serial);
  if (!c) notFound();
  const plant = plantByName(c.plant);
  const l = lagosOf(c.hour);
  const live = data.ids !== null;
  const ids = data.ids;

  const steps = [
    {
      done: true,
      title: "Reading posted",
      body: `${c.plant} posted ${kwh(c.kWh)} kWh for ${hourRange(l.hour)} to its meter topic. Only the seller's key can post there.`,
      ref: (
        <>
          Meter message #{c.meterSeq}
          {ids?.meter[c.plant] ? (
            <>
              {" "}
              on <LedgerId id={ids.meter[c.plant]} kind="topic" live={live} />
            </>
          ) : null}
        </>
      ),
    },
    {
      done: true,
      title: "Checked and minted",
      body: `The issuer read the reading itself, checked it against its own weather data for ${plant?.place ?? "the plant"}, and minted certificate #${c.serial}.`,
      ref: (
        <>
          Mint <LedgerId id={c.mintTx} kind="tx" live={live} /> at {lagosClock(c.readAt)}
        </>
      ),
    },
    {
      done: Boolean(c.offer),
      title: "Offered",
      body: c.offer ? `Offered on the market topic for ${usd(c.offer.priceUSD, 6)} USD, ${c.offer.rule === "scarce" ? "a scarce hour priced at 1.25 times base" : "the base price of 3 USD per MWh"}.` : "Not offered yet.",
      ref: c.offer ? <span className="num text-[12px] text-muted">{c.offer.offerId}</span> : null,
    },
    {
      done: Boolean(c.sale),
      title: c.sale?.viaSchedule ? "Bought after a human signed" : "Bought",
      body: c.sale
        ? `One atomic transfer: the certificate to the buyer, ${usd(c.sale.priceUSD, 6)} USD from the treasury allowance to the seller.${c.sale.viaSchedule ? " It was above the 1.00 USD cap, so it waited as a scheduled transaction until a person signed." : ""}`
        : "Still held by the seller.",
      ref: c.sale ? (
        <>
          Sale <LedgerId id={c.sale.tx} kind="tx" live={live} />
        </>
      ) : null,
    },
    {
      done: Boolean(c.burnTx),
      title: "Retired",
      body: c.burnTx ? "Returned with a claim memo and burned, so it cannot be sold or claimed again." : "Not retired yet. The buyer agent does not retire certificates on its own yet.",
      ref: c.burnTx ? (
        <>
          Burn <LedgerId id={c.burnTx} kind="tx" live={live} />
        </>
      ) : null,
    },
  ];

  return (
    <>
      <PageTitle
        title={`Certificate ${c.serial}`}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            {c.plant} <PlantTag simulated={plant?.simulated ?? true} /> · {dayLong(l.date)}, {hourRange(l.hour)} · {kwh(c.kWh)} kWh
          </span>
        }
        right={<SourcePill source={data.source} />}
      />
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <section className="panel p-5 md:p-7" aria-label="Trace">
          <ol className="relative">
            {steps.map((s, i) => (
              <li key={s.title} className="relative grid grid-cols-[32px_1fr] gap-4 pb-7 last:pb-0">
                {i < steps.length - 1 ? <span className="absolute top-8 left-[15px] h-[calc(100%-28px)] w-px bg-ink/10" aria-hidden="true" /> : null}
                <span className={`grid size-8 place-items-center rounded-full ${s.done ? "bg-green text-paper" : "border line bg-paper text-muted"}`}>
                  {s.done ? <Check size={16} strokeWidth={2.25} aria-hidden="true" /> : <Circle size={10} aria-hidden="true" />}
                </span>
                <div>
                  <h2 className={`text-[16px] font-medium ${s.done ? "" : "text-muted"}`}>{s.title}</h2>
                  <p className="mt-1 text-[14px] leading-6 text-ink-2">{s.body}</p>
                  {s.ref ? <p className="mt-1.5 text-[13px] text-ink-2">{s.ref}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
        <aside className="space-y-4">
          <section className="rounded-[var(--radius-panel)] bg-ink p-6 text-paper">
            <p className="text-[13px] text-paper/60">The claim</p>
            <p className="mt-2 font-display text-[24px] leading-8 font-semibold">
              {kwh(c.kWh)} kWh of {plant?.tech ?? "clean"} power, made {hourRange(l.hour)} Lagos on {dayLong(l.date)}
            </p>
            <p className="mt-3 text-[13px] leading-5 text-paper/70">A demo attestation, not an accredited registry certificate.</p>
          </section>
          {!live ? (
            <p className="rounded-2xl bg-sunk p-4 text-[13px] leading-5 text-ink-2">
              These ids are sample ids, so they do not open HashScan. On testnet each step links to its transaction.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <ButtonLink href={`/hours?h=${c.hour}`} variant="quiet">Open the hour</ButtonLink>
            <ButtonLink href="/certificates" variant="quiet">All certificates</ButtonLink>
          </div>
          <Link href="/audit" className="block text-[13px] text-ink-2 underline decoration-ink/30 underline-offset-4">
            See the raw audit messages
          </Link>
        </aside>
      </div>
    </>
  );
}
