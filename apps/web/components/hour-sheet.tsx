import Link from "next/link";
import { X } from "lucide-react";
import type { DataSet, Hour } from "@/lib/types";
import { plantByName } from "@/lib/config";
import { dayLong, hourRange } from "@/lib/time";
import { STATE_LABEL, kwh, price } from "@/lib/view";
import { decisionTitle } from "./decision-row";
import { ButtonLink, LedgerId, PlantTag, Square } from "./ui";

/** One hour opened: readings, offers, the decision and the agent's own reason. */
export function HourSheet({ h, data, closeHref }: { h: Hour; data: DataSet; closeHref: string }) {
  const d = h.decision;
  const chosen = new Set(d.kind === "buy" || d.kind === "waiting" ? (d.serials.length ? d.serials : [d.serial]) : []);
  const serials = [...chosen].filter((x) => x > 0);
  const live = data.ids !== null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch md:p-4">
      <Link href={closeHref} scroll={false} aria-label="Close the hour" className="absolute inset-0 bg-ink/25" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="hour-title"
        className="enter relative max-h-[88dvh] w-full overflow-y-auto rounded-t-[20px] bg-surface p-5 shadow-[0_-8px_32px_rgb(21_22_26/0.12)] md:max-h-none md:w-[440px] md:rounded-[20px] md:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="hour-title" className="text-[20px] leading-7 font-medium">
              {dayLong(h.date)}, {hourRange(h.lagos)}
            </h2>
            <p className="mt-1 flex items-center gap-2 text-[14px] text-ink-2">
              <Square state={h.state} />
              {h.isNow ? "In progress" : STATE_LABEL[h.state]}
            </p>
            {h.load ? (
              <p className="num mt-1 text-[12px] text-muted">
                {kwh(h.load.covered)} of {kwh(h.load.kWh)} kWh covered
              </p>
            ) : null}
          </div>
          <Link href={closeHref} scroll={false} aria-label="Close" className="grid size-8 place-items-center rounded-[8px] text-ink-2 transition-colors hover:bg-sunk hover:text-ink">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </Link>
        </div>

        {h.state === "future" ? null : (
          <>
            <Section title="Readings" count={h.readings.length}>
              {h.readings.length ? (
                <ul>
                  {h.readings.map((r) => (
                    <Row key={r.plant} left={<>{r.plant} <PlantTag simulated={plantByName(r.plant)?.simulated ?? true} /></>} right={`${kwh(r.kWh)} kWh · #${r.meterSeq}`} />
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-muted">None</p>
              )}
            </Section>

            <Section title="Offers" count={h.offers.length}>
              {h.offers.length ? (
                <ul>
                  {h.offers.map((o) => (
                    <Row
                      key={o.offerId}
                      left={
                        <>
                          {o.plant}
                          {o.rule !== "normal" ? <span className="text-[12px] text-muted"> {o.rule === "scarce" ? "scarce" : "stored"}</span> : null}
                          {chosen.has(o.serial) ? <span className="text-[12px] text-green"> {d.kind === "waiting" ? "held" : "bought"}</span> : null}
                        </>
                      }
                      right={`${kwh(o.kWh)} kWh · ${price(o.priceUSD)}`}
                    />
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-muted">None</p>
              )}
            </Section>

            {h.rejections.length ? (
              <Section title="Rejected by the issuer" count={h.rejections.length}>
                <ul className="space-y-2">
                  {h.rejections.map((r, i) => (
                    <li key={`x-${r.plant}-${i}`} className="text-[13px]">
                      <span className="flex justify-between gap-3">
                        <span>{r.plant}</span>
                        <span className="num text-[12px] text-ink-2">{kwh(r.kWh)} kWh claimed</span>
                      </span>
                      <span className="num mt-0.5 block text-[12px] leading-5 text-coral-text">{r.reason}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}

            {h.refused.length ? (
              <Section title="Refused by the buyer" count={h.refused.length}>
                <ul className="space-y-3">
                  {h.refused.map((r) => (
                    <li key={r.offerId} className="text-[13px]">
                      <span className="num block truncate text-[12px] text-ink-2">{r.offerId}</span>
                      {r.reasons.map((x) => (
                        <span key={x} className="num mt-0.5 block text-[12px] leading-5 text-coral-text">
                          {x}
                        </span>
                      ))}
                      {r.note ? (
                        <span className="mt-2 block rounded-[8px] bg-sunk px-3 py-2">
                          <span className="block text-[12px] text-muted">Note in the offer, not followed</span>
                          <q className="num mt-0.5 block text-[12px] leading-5 break-words text-ink-2">{r.note}</q>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}

            <Section title={decisionTitle(h)}>
              {d.kind !== "none" ? <p className="num text-[12px] leading-5 text-ink-2">{d.why}</p> : null}
              {d.kind === "buy" ? (
                <p className="mt-2 text-[13px] text-ink-2">
                  Sale <LedgerId id={d.tx} kind="tx" live={live} />
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {d.kind === "buy"
                  ? serials.slice(0, 4).map((x, i) => (
                      <ButtonLink key={x} variant={i === 0 ? "ink" : "quiet"} href={`/certificates/${x}`}>
                        Certificate #{x}
                      </ButtonLink>
                    ))
                  : null}
                {d.kind === "buy" && serials.length > 4 ? <span className="self-center text-[12px] text-muted">and {serials.length - 4} more</span> : null}
                {d.kind === "waiting" ? <ButtonLink href="/controls">Review</ButtonLink> : null}
              </div>
            </Section>
          </>
        )}
      </aside>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="mt-5 border-t line pt-4">
      <h3 className="mb-2 flex items-baseline gap-2 text-[14px] font-medium">
        {title}
        {count !== undefined ? <span className="num text-[12px] font-normal text-muted">{count}</span> : null}
      </h3>
      {children}
    </section>
  );
}

function Row({ left, right }: { left: React.ReactNode; right: string }) {
  return (
    <li className="flex h-8 items-center justify-between gap-3 text-[13px]">
      <span className="min-w-0 truncate">{left}</span>
      <span className="num text-[12px] text-ink-2">{right}</span>
    </li>
  );
}
