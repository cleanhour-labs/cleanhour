import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getData, getNet } from "@/lib/data";
import { STORAGE, isStorage, plantByName } from "@/lib/config";
import { dayLong, hourRange, lagosClock, lagosOf } from "@/lib/time";
import { kwh, price } from "@/lib/view";
import { nftNow } from "@/lib/mirror";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ButtonLink, EnsName, LedgerId, PageTitle, PlantTag, TextLink } from "@/components/ui";
import { Mark } from "@/components/mark";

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
  const now = data.ids ? await nftNow(await getNet(), data.ids.collection, c.serial).catch(() => null) : null;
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

  const retired = Boolean(now?.deleted || c.burnTx);
  const seal = retired ? "Retired" : c.sale ? "Bought" : "Issued";
  const source = stored ? "stored" : plant?.tech === "wind" ? "wind" : "solar";
  return (
    <>
      <Link href="/certificates" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-ink-2 transition-colors hover:text-ink">
        <ArrowLeft size={14} strokeWidth={1.6} aria-hidden="true" /> All certificates
      </Link>
      <PageTitle title={`Certificate #${c.serial}`} sub={`${dayLong(l.date)}, ${hourRange(l.hour)}`} />
      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        <article className="cert enter relative overflow-hidden rounded-[var(--radius-panel)] p-3 md:p-4" aria-label="The certificate">
          <div className="cert-frame relative h-full rounded-[10px] px-6 py-7 md:px-9 md:py-9">
            <header className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2.5">
                <Mark size={26} />
                <span className="text-[13px] font-medium tracking-[0.18em] uppercase">Cleanhour</span>
              </span>
              <span className="num text-[12px] text-ink-2">No. {String(c.serial).padStart(6, "0")}</span>
            </header>

            <p className="mt-8 text-center text-[12px] tracking-[0.28em] text-ink-2 uppercase">Certificate of hourly clean energy</p>
            <p className="fig mt-4 text-center text-[64px] leading-none font-medium tracking-[-0.03em] md:text-[76px]">
              {kwh(c.kWh)}
              <span className="ml-2 text-[22px] font-normal tracking-normal text-ink-2">kWh</span>
            </p>
            <p className="mx-auto mt-5 max-w-[440px] text-center text-[14px] leading-6 text-ink-2">
              This certifies that <b className="font-medium text-ink">{kwh(c.kWh)} kWh</b> of {source} energy from <b className="font-medium text-ink">{c.plant}</b>
              {plant ? <> ({plant.place})</> : null} was {stored ? "delivered from storage" : "generated"} between{" "}
              <b className="font-medium text-ink">{hourRange(l.hour)}</b> on {dayLong(l.date)}, Lagos time, checked against the weather and the plant&apos;s capacity before it was minted.
            </p>

            <dl className="mt-7 grid grid-cols-2 gap-x-4 gap-y-4 border-y line py-5 text-[13px] sm:grid-cols-3">
              <Item k="Plant" v={<>{c.plant} <PlantTag simulated={plant?.simulated ?? true} /></>} />
              <Item k="Source" v={stored ? `Battery, ${STORAGE.place}` : plant ? `${plant.tech === "wind" ? "Wind" : "Solar"}, ${plant.place}` : "Unknown"} />
              <Item k="Zone" v={plant?.zone ?? "NG-LAGOS"} />
              <Item k="Hour, Lagos" v={`${hourRange(l.hour)}`} />
              <Item k="Minted" v={`${dayLong(l.date).split(",")[0]} at ${lagosClock(c.readAt)}`} />
              <Item k="Status" v={status} />
            </dl>

            <div className="mt-7 flex items-end justify-between gap-6">
              <div className="grid flex-1 grid-cols-2 gap-6 text-[12px]">
                <Signature who="Issued by" name={ens ? <EnsName name={ens.issuer} /> : "the issuer"} />
                <Signature who={c.sale ? "Matched to" : "Held by"} name={c.sale ? (ens ? <EnsName name={ens.buyer} /> : "dc-lagos") : "the seller"} />
              </div>
              <Seal label={seal} retired={retired} />
            </div>

            <p className="mt-6 text-center text-[11px] text-muted">
              Demo attestation, not a registry certificate
              {data.ids ? (
                <>
                  {" · "}
                  <LedgerId id={data.ids.collection} kind="token" serial={c.serial} live={live} />
                </>
              ) : null}
            </p>
          </div>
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

function Signature({ who, name }: { who: string; name: React.ReactNode }) {
  return (
    <div>
      <div className="cert-sign h-7 border-b line-strong" aria-hidden="true" />
      <p className="mt-1.5 text-muted">{who}</p>
      <p className="mt-0.5 truncate">{name}</p>
    </div>
  );
}

/** The seal: a ring of text around the mark, green once the energy is claimed. */
function Seal({ label, retired }: { label: string; retired: boolean }) {
  const ring = `VERIFIED ON HEDERA · ${label.toUpperCase()} · CLEANHOUR · `;
  return (
    <div className={`seal relative grid size-[104px] shrink-0 place-items-center rounded-full ${retired ? "seal-retired" : ""}`} aria-label={`Seal: ${label}`} role="img">
      <svg viewBox="0 0 100 100" className="seal-ring absolute inset-0 size-full" aria-hidden="true">
        <defs>
          <path id="seal-path" d="M50,50 m-38,0 a38,38 0 1,1 76,0 a38,38 0 1,1 -76,0" />
        </defs>
        <circle cx="50" cy="50" r="48" fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="50" cy="50" r="29" fill="none" stroke="currentColor" strokeWidth="0.6" strokeDasharray="2 2" />
        <text fontSize="7.4" letterSpacing="1.2" fill="currentColor" className="num">
          <textPath href="#seal-path">{ring}</textPath>
        </text>
      </svg>
      <span className="relative text-[11px] font-semibold tracking-[0.12em] uppercase">{label}</span>
    </div>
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
