import Link from "next/link";
import { X } from "lucide-react";
import type { DataSet, Hour } from "@/lib/types";
import { plantByName } from "@/lib/config";
import { dayLong, hourRange } from "@/lib/time";
import { STATE_LABEL, kwh, usd } from "@/lib/view";
import { decisionTitle } from "./decision-row";
import { ButtonLink, Chip, LedgerId, PlantTag } from "./ui";

/** One hour opened: the readings, every offer, what the buyer decided and why. */
export function HourSheet({ h, data, closeHref }: { h: Hour; data: DataSet; closeHref: string }) {
  const d = h.decision;
  const chosen = d.kind === "buy" || d.kind === "waiting" ? d.serial : null;
  const live = data.ids !== null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch md:p-4">
      <Link href={closeHref} scroll={false} aria-label="Close the hour" className="absolute inset-0 bg-ink/30" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="hour-title"
        className="relative max-h-[88dvh] w-full overflow-y-auto rounded-t-[28px] bg-surface p-5 shadow-[0_-12px_40px_rgb(21_22_26/0.18)] md:max-h-none md:w-[440px] md:rounded-[28px] md:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="hour-title" className="font-display text-[22px] leading-7 font-semibold">
              {dayLong(h.date)}, {hourRange(h.lagos)}
            </h2>
            <p className="mt-2 flex items-center gap-2 text-[14px] text-ink-2">
              <span className={`cell cell-${h.state} size-4`} aria-hidden="true" />
              {h.isNow ? "Now, still running" : STATE_LABEL[h.state]}
            </p>
          </div>
          <Link href={closeHref} scroll={false} aria-label="Close" className="grid size-9 place-items-center rounded-full bg-sunk hover:bg-well">
            <X size={18} aria-hidden="true" />
          </Link>
        </div>

        {h.state === "future" ? (
          <p className="mt-6 text-[14px] leading-6 text-ink-2">This hour has not ended. The seller posts its readings about ten minutes after the hour, then the buyer decides.</p>
        ) : (
          <>
            <section className="mt-6 border-t line pt-4">
              <h3 className="text-[15px] font-medium">Readings · {h.readings.length}</h3>
              {h.readings.length ? (
                <ul className="mt-2 space-y-1.5">
                  {h.readings.map((r) => (
                    <li key={r.plant} className="num flex justify-between gap-3 text-[13px]">
                      <span>{r.plant}</span>
                      <span className="text-ink-2">
                        {kwh(r.kWh)} kWh · meter #{r.meterSeq}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[13px] text-ink-2">No plant produced 50 W or more this hour.</p>
              )}
            </section>

            <section className="mt-5 border-t line pt-4">
              <h3 className="text-[15px] font-medium">Offers · {h.offers.length + h.rejections.length}</h3>
              <ul className="mt-3 space-y-2">
                {h.rejections.map((r) => (
                  <li key={`x-${r.plant}`} className="rounded-2xl bg-coral-wash/60 p-3">
                    <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                      {r.plant} <PlantTag simulated={plantByName(r.plant)?.simulated ?? true} />
                      <span className="ml-auto">
                        <Chip tone="coral">Rejected by the issuer</Chip>
                      </span>
                    </p>
                    <p className="num mt-1.5 text-[12px] text-ink-2">{kwh(r.kWh)} kWh claimed · not certified</p>
                    <p className="mt-1 text-[13px] text-coral-text">{r.reason}</p>
                  </li>
                ))}
                {h.offers.map((o) => (
                  <li key={o.offerId} className={`rounded-2xl p-3 ${o.serial === chosen ? "bg-green-wash" : "bg-paper"}`}>
                    <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                      {o.plant} <PlantTag simulated={plantByName(o.plant)?.simulated ?? true} />
                      {o.serial === chosen ? (
                        <span className="ml-auto">
                          <Chip tone="green">{d.kind === "waiting" ? "Held" : "Bought"}</Chip>
                        </span>
                      ) : null}
                    </p>
                    <p className="num mt-1.5 text-[12px] text-ink-2">
                      {kwh(o.kWh)} kWh · {usd(o.priceUSD, 4)} USD · {o.rule === "scarce" ? "scarce, price x1.25" : "base price"}
                    </p>
                  </li>
                ))}
                {!h.offers.length && !h.rejections.length ? <li className="text-[13px] text-ink-2">No certificate was offered for this hour.</li> : null}
              </ul>
            </section>

            <section className="mt-5 border-t line pt-4">
              <h3 className="text-[15px] font-medium">Decision: {decisionTitle(h)}</h3>
              <p className="mt-2 text-[14px] leading-6 text-ink-2">{d.kind === "none" ? "" : d.why}</p>
              {d.kind === "buy" ? (
                <p className="mt-2 text-[13px] text-ink-2">
                  Sale <LedgerId id={d.tx} kind="tx" live={live} />
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {d.kind === "buy" ? <ButtonLink href={`/certificates/${d.serial}`}>Trace certificate {d.serial}</ButtonLink> : null}
                {d.kind === "waiting" ? <ButtonLink href="/controls">Review and sign</ButtonLink> : null}
                {h.rejections.length ? <ButtonLink href={`/decisions?kind=rejected`} variant="quiet">Open the rejection</ButtonLink> : null}
              </div>
            </section>
          </>
        )}
      </aside>
    </div>
  );
}
