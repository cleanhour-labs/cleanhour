import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getData } from "@/lib/data";
import { STORAGE, isStorage, plantByName } from "@/lib/config";
import { dayLong, hourRange, lagosClock, lagosOf } from "@/lib/time";
import { kwh, price } from "@/lib/view";
import { nftNow } from "@/lib/mirror";
import { ButtonLink, EnsName, LedgerId, PageTitle, PlantTag, TextLink } from "@/components/ui";

export async function generateMetadata({ params }: { params: Promise<{ serial: string }> }): Promise<Metadata> {
  return { title: `Certificate ${(await params).serial}` };
}

export default async function CertificatePage({ params }: { params: Promise<{ serial: string }> }) {
  const serial = Number((await params).serial);
  const data = await getData();
  const c = data.certificates.find((x) => x.serial === serial);
  if (!c) notFound();
  const plant = plantByName(c.plant);
  const stored = isStorage(c.plant);
  const l = lagosOf(c.hour);
  const live = data.ids !== null;
  // A battery certificate's sequence number points at the issuer's discharge event, not at a meter.
  const meterTopic = stored ? data.ids?.audit.issuer : data.ids?.meter[c.plant];
  // The holder right now, from the ledger. A failed read falls back to what the agents' messages say.
  const now = data.ids ? await nftNow(data.ids.collection, c.serial).catch(() => null) : null;
  const acc = data.ids?.accounts;
  const ens = data.ids?.ens;
  const status: React.ReactNode =
    now?.deleted || c.burnTx ? (
      "Retired"
    ) : now && acc && now.owner === acc.buyer ? (
      <>Owned by {ens ? <EnsName name={ens.buyer} /> : "dc-lagos"}</>
    ) : now && acc && now.owner === acc.issuer ? (
      "Held by the issuer"
    ) : now && acc && now.owner === acc.seller ? (
      "Held by the seller"
    ) : now && acc && now.owner === acc.battery ? (
      <>Held by {ens?.battery ? <EnsName name={ens.battery} /> : "the battery"}</>
    ) : c.sale ? (
      "Owned by dc-lagos"
    ) : (
      stored ? "Held by the battery" : "Held by the seller"
    );

  const steps: { done: boolean; title: string; fact: string; ref?: React.ReactNode }[] = [
    {
      done: true,
      title: stored ? "Discharge" : "Reading",
      fact: `${kwh(c.kWh)} kWh, ${hourRange(l.hour)}`,
      ref: (
        <>
          {stored ? "issuer event" : "meter"} #{c.meterSeq}
          {meterTopic ? <> on <LedgerId id={meterTopic} kind="topic" live={live} /></> : null}
        </>
      ),
    },
    {
      done: true,
      title: "Checked and minted",
      fact: `at ${lagosClock(c.readAt)}`,
      ref: <LedgerId id={c.mintTx} kind="tx" live={live} />,
    },
    {
      done: Boolean(c.offer),
      title: "Offered",
      fact: c.offer ? `${price(c.offer.priceUSD)} USD, ${c.offer.rule === "scarce" ? "scarce hour" : c.offer.rule === "storage" ? "stored energy" : "base price"}` : "not yet",
      ref: c.offer ? <span className="num text-[12px] text-muted">{c.offer.offerId}</span> : undefined,
    },
    {
      done: Boolean(c.sale),
      title: c.sale?.viaSchedule ? "Bought, signed by a person" : "Bought",
      fact: c.sale ? `${price(c.sale.priceUSD)} USD, certificate and payment in one transaction` : stored ? "held by the battery" : "held by the seller",
      ref: c.sale ? <LedgerId id={c.sale.tx} kind="tx" live={live} /> : undefined,
    },
    {
      done: Boolean(c.burnTx),
      title: "Retired",
      fact: c.burnTx ? "burned with a claim memo" : "not yet",
      ref: c.burnTx ? <LedgerId id={c.burnTx} kind="tx" live={live} /> : undefined,
    },
  ];

  return (
    <>
      <PageTitle title={`Certificate #${c.serial}`} sub={`${dayLong(l.date)}, ${hourRange(l.hour)}`} />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <article className="panel relative overflow-hidden p-6 md:p-8" aria-label="The certificate">
          <span className="absolute inset-x-0 top-0 h-1 bg-green" aria-hidden="true" />
          <p className="flex items-baseline justify-between gap-3 text-[13px] text-ink-2">
            <span>Hourly clean energy</span>
            <span className="num text-[12px]">#{c.serial}</span>
          </p>
          <p className="fig mt-8 text-[56px] leading-none font-medium tracking-[-0.03em]">
            {kwh(c.kWh)}
            <span className="ml-2 text-[20px] font-normal tracking-normal text-ink-2">kWh</span>
          </p>
          <dl className="mt-8 grid grid-cols-2 gap-x-4 gap-y-4 border-t line pt-5 text-[13px]">
            <Item k="Plant" v={<>{c.plant} <PlantTag simulated={plant?.simulated ?? true} /></>} />
            <Item k="Source" v={stored ? `Battery, ${STORAGE.place}` : plant ? `${plant.tech === "wind" ? "Wind" : "Solar"}, ${plant.place}` : "Unknown"} />
            <Item k="Hour, Lagos" v={`${hourRange(l.hour)}`} />
            <Item k="Day" v={dayLong(l.date)} />
            <Item k="Zone" v={plant?.zone ?? "NG-LAGOS"} />
            <Item k="Status" v={status} />
          </dl>
          <p className="mt-6 text-[12px] text-muted">Demo attestation, not a registry certificate</p>
        </article>

        <section className="panel p-6 md:p-8" aria-label="Trace">
          <h2 className="panel-title mb-5">Trace</h2>
          <ol>
            {steps.map((s, i) => (
              <li key={s.title} className="relative grid grid-cols-[20px_1fr] gap-4 pb-6 last:pb-0">
                {i < steps.length - 1 ? <span className="absolute top-6 left-[9.5px] h-[calc(100%-20px)] w-px bg-ink/10" aria-hidden="true" /> : null}
                <span className={`mt-1 size-[12px] translate-x-[4px] rounded-[3px] ${s.done ? "bg-green" : "border line-strong bg-paper"}`} aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className={`text-[14px] font-medium ${s.done ? "" : "text-muted"}`}>{s.title}</h3>
                  <p className="mt-0.5 text-[13px] text-ink-2">{s.fact}</p>
                  {s.ref ? <p className="mt-1 text-[12px]">{s.ref}</p> : null}
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap items-center gap-4 border-t line pt-5">
            <ButtonLink href={`/hours?h=${c.hour}`} variant="quiet">Open the hour</ButtonLink>
            <TextLink href="/audit">Audit messages</TextLink>
          </div>
        </section>
      </div>
    </>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[12px] text-muted">{k}</dt>
      <dd className="mt-1">{v}</dd>
    </div>
  );
}
