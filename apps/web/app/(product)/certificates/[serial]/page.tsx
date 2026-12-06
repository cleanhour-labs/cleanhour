import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getData, getNet } from "@/lib/data";
import { STORAGE, isStorage, plantByName } from "@/lib/config";
import { dayLong, hourRange, lagosClock, lagosOf } from "@/lib/time";
import { kwh, price } from "@/lib/view";
import type { Certificate, Rule } from "@/lib/types";
import { nftCertificate, nftNow, topicSince } from "@/lib/mirror";
import { fetchPlant } from "@/lib/plants";
import { buildMarket, certificateMarket } from "@/lib/market";
import { marketContext } from "@/lib/market-context";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { ButtonLink, EnsName, LedgerId, PageTitle, PlantTag, TextLink } from "@/components/ui";
import { Mark } from "@/components/mark";

export async function generateMetadata({ params }: { params: Promise<{ serial: string }> }): Promise<Metadata> {
  return { title: `Certificate ${(await params).serial}` };
}

export default async function CertificatePage({ params }: { params: Promise<{ serial: string }> }) {
  const serial = Number((await params).serial);
  const data = await getData();
  // The dashboard's feed covers the fleet's plants; a plant someone added is read from the ledger itself.
  const found: Certificate | null = data.certificates.find((x) => x.serial === serial) ?? (data.ids ? await nftCertificate(await getNet(), data.ids.collection, serial).catch(() => null) : null);
  if (!found) notFound();
  let c: Certificate = found;
  const plant = plantByName(c.plant);
  const stored = isStorage(c.plant);
  const l = lagosOf(c.hour);
  const live = data.ids !== null;
  // The independent weather the issuer bought for this hour's day (WeatherXM over x402 on Base), from its audit topic.
  const wxm = stored
    ? undefined
    : data.audit.filter((e) => e.topic === "issuer" && e.type === "weather.bought" && e.data.date === c.hour.slice(0, 10)).at(0);
  const wxmTx = typeof wxm?.data.baseTx === "string" && /^0x[0-9a-f]{64}$/i.test(wxm.data.baseTx) ? wxm.data.baseTx : null;
  // A battery certificate's sequence number points at the issuer's discharge event, not at a meter.
  const meterTopic = stored ? data.ids?.audit.issuer : (data.ids?.meter[c.plant] ?? (await fetchPlant(await getNet(), c.plant).catch(() => null))?.meterTopic);
  // The holder right now, from the ledger. A failed read falls back to what the agents' messages say.
  const now = data.ids ? await nftNow(await getNet(), data.ids.collection, c.serial).catch(() => null) : null;
  const acc = data.ids?.accounts;
  const ens = data.ids?.ens;
  // Its market story: the offer and every bid that named it (any buyer, including people's agents).
  const net = await getNet();
  const ctx = data.ids ? await marketContext(net, data.ids).catch(() => null) : null;
  const raw = data.ids ? await topicSince(net, data.ids.market, Math.floor(Date.parse(`${c.hour.slice(0, 13)}:00:00Z`) / 1000) - 3600, 30).catch(() => null) : null;
  const story = raw && ctx ? certificateMarket(buildMarket(raw, { sellers: ctx.sellers, buyers: ctx.buyers }, new Date()), c.serial) : null;
  const winner = story?.winner ?? null;
  // The offer from the market topic when the dashboard's feed doesn't have it (plants people added).
  if (!c.offer && story?.offers[0]) {
    const o = story.offers[0];
    c = { ...c, offer: { offerId: o.offerId, priceUSD: o.askUSD, rule: (o.rule === "scarce" || o.rule === "storage" ? o.rule : "normal") as Rule } };
  }
  const nameOf = (a: string) => ctx?.names.get(a) ?? a;
  const buyerOf = (a: string) => {
    const h = ctx?.buyerHref(a);
    return h ? (
      <Link href={h} className="underline decoration-ink/15 underline-offset-4 hover:decoration-ink/60">
        {nameOf(a)}
      </Link>
    ) : (
      <span>{nameOf(a)}</span>
    );
  };
  const status: React.ReactNode =
    now?.deleted || c.burnTx ? (
      "Retired"
    ) : now && acc && now.owner === acc.buyer ? (
      <>Owned by {ens ? <EnsName name={ens.buyer} /> : "dc-lagos"}</>
    ) : now && acc && now.owner === acc.issuer ? (
      "Held by the issuer"
    ) : now && acc && now.owner === acc.seller ? (
      "Held by the seller"
    ) : now?.owner && ctx?.names.has(now.owner) ? (
      <>Owned by {buyerOf(now.owner)}</>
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
    ...(wxm
      ? [
          {
            done: true,
            title: "Weather cross-check",
            fact: `WeatherXM, ${String(wxm.data.costUSD ?? "0.001").replace(/0+$/, "")} USDC over x402 on Base`,
            ref: wxmTx ? (
              <a href={`https://basescan.org/tx/${wxmTx}`} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-0.5 text-[12px] text-ink underline decoration-ink/20 underline-offset-2 hover:decoration-ink/50">
                {wxmTx.slice(0, 10)}…{wxmTx.slice(-6)}
                <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
              </a>
            ) : undefined,
          },
        ]
      : []),
    {
      done: true,
      title: "Checked and minted",
      fact: `at ${lagosClock(c.readAt)}`,
      ref: c.mintTx ? <LedgerId id={c.mintTx} kind="tx" live={live} /> : <span className="num text-[12px] text-muted">collection {data.ids?.collection} #{c.serial}</span>,
    },
    {
      done: Boolean(c.offer),
      title: "Offered",
      fact: c.offer ? `${price(c.offer.priceUSD)} USD, ${c.offer.rule === "scarce" ? "scarce hour" : c.offer.rule === "storage" ? "stored energy" : "base price"}` : "not yet",
      ref: c.offer ? <span className="num text-[12px] text-muted">{c.offer.offerId}</span> : undefined,
    },
    c.sale || !winner
      ? {
          done: Boolean(c.sale),
          title: c.sale?.viaSchedule ? "Bought, signed by a person" : "Bought",
          fact: c.sale ? `${price(c.sale.priceUSD)} USD, certificate and payment in one transaction` : stored ? "held by the battery" : "held by the seller",
          ref: c.sale ? <LedgerId id={c.sale.tx} kind="tx" live={live} /> : undefined,
        }
      : {
          done: true,
          title: `Bought by ${nameOf(winner.buyer)}`,
          fact: `${winner.bidUSD !== null ? `${winner.bidUSD} USD` : "at the asking price"}, certificate and payment in one transaction`,
          ref: <span className="num text-[12px] text-muted">bundle {winner.bundle}</span>,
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

            {wxm ? (
              <p className="mt-4 flex flex-wrap items-center justify-center gap-x-1.5 text-center text-[12px] leading-5 text-ink-2">
                <span aria-hidden="true" className="text-green">✓</span> Cross-checked with WeatherXM: {String(wxm.data.hours ?? 24)} hours of independent weather for this area, bought for{" "}
                {String(wxm.data.costUSD ?? "0.001").replace(/0+$/, "")} USDC over x402 on Base
                {wxmTx ? (
                  <a href={`https://basescan.org/tx/${wxmTx}`} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-0.5 text-ink underline decoration-ink/20 underline-offset-2 hover:decoration-ink/50">
                    Basescan
                    <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
                  </a>
                ) : null}
              </p>
            ) : null}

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

      <section className="panel mt-4 p-6 md:p-8" aria-label="Market">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="panel-title">On the market</h2>
          <TextLink href={`/market?plant=${c.plant}`}>Market</TextLink>
        </div>
        {!story ? (
          <p className="text-[14px] text-muted">The market topic could not be read just now.</p>
        ) : !story.offers.length ? (
          <p className="text-[14px] text-muted">Not offered on the market (yet).</p>
        ) : (
          <>
            {story.offers.map((o) => (
              <p key={o.offerId} className="text-[14px]">
                Offered by {nameOf(o.seller)} at <span className="fig">{o.askUSD} USD</span> ({o.usdPerMWh} USD/MWh{o.rule === "scarce" ? ", scarce hour" : ""}), <span className="text-muted">{lagosClock(o.at)}</span>
              </p>
            ))}
            {story.bids.length ? (
              <ul className="mt-4">
                {story.bids.map((b) => (
                  <li key={b.bundle} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 border-t line py-2.5 text-[13px] first:border-t-0 md:grid-cols-[110px_1fr_120px_auto]">
                    <span className="num text-[12px] text-muted">{lagosClock(b.at)}</span>
                    <span>{buyerOf(b.buyer)} bid</span>
                    <span className="num text-[12px] md:text-right">{b.bidUSD !== null ? `${b.bidUSD} USD` : "asking price"}</span>
                    <span className={`text-[12px] md:text-right ${b.outcome === "won" ? "text-green" : b.outcome === "lost" ? "text-coral-text" : "text-muted"}`}>{b.outcome === "won" ? "won" : b.outcome === "lost" ? "lost" : "pending"}</span>
                    {b.reason ? <span className="col-span-full text-[12px] text-muted md:col-start-2">{b.reason}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[14px] text-muted">No bids yet.</p>
            )}
            <p className="mt-4 text-[12px] text-muted">From the market topic: the seller sells to the highest bid within 30 seconds of the first; on a tie the earlier bid wins.</p>
          </>
        )}
      </section>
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
