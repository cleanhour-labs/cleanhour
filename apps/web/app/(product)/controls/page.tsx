import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { RULES } from "@/lib/config";
import { dayLong, dayShort, hh } from "@/lib/time";
import { allHours, kwh, price, today, usd } from "@/lib/view";
import { LedgerId, PageTitle, Panel, Square } from "@/components/ui";

export const metadata: Metadata = { title: "Controls" };

export default async function ControlsPage() {
  const data = await getData();
  const day = today(data);
  const b = day.book;
  const live = data.ids !== null;
  const waiting = allHours(data).filter((h) => h.decision.kind === "waiting");
  const refusals = allHours(data).filter((h) => h.decision.kind === "dirty" && h.decision.overBudget);
  const parts = [
    { k: "Certificates", v: b.purchasesUSD, cls: "bg-ink" },
    { k: "Supply feed", v: b.supplyFeesUSD, cls: "bg-ink/40" },
    { k: "Base calls", v: b.baseCallsUSD, cls: "bg-ink/20" },
  ];

  return (
    <>
      <PageTitle title="Controls" sub={dayLong(day.date)} />

      <Panel title="Awaiting your signature" action={<span className="num text-[12px] text-muted">{waiting.length}</span>}>
        {waiting.length ? (
          <ul className="space-y-3">
            {waiting.map((h) =>
              h.decision.kind === "waiting" ? (
                <li key={h.id} className="grid gap-4 border-t line pt-4 first:border-t-0 first:pt-0 md:grid-cols-[1fr_auto] md:items-center">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-[15px] font-medium">
                      <Square state="waiting" />
                      {dayShort(h.date)}, {hh(h.lagos)}:00 · {h.decision.plant}
                    </p>
                    <p className="num mt-1 text-[12px] text-ink-2">
                      {kwh(h.decision.kWh)} kWh · {price(h.decision.priceUSD)} USD · schedule <LedgerId id={h.decision.scheduleId} kind="schedule" live={live} />
                    </p>
                  </div>
                  <div>
                    <p className="text-[12px] text-muted">Operator console</p>
                    <code className="num mt-1 block rounded-[8px] bg-ink px-3 py-2 text-[12px] text-paper">pnpm approve-buy {h.decision.scheduleId}</code>
                  </div>
                </li>
              ) : null,
            )}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">Nothing to sign</p>
        )}
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Today's budget">
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="fig text-[40px] leading-none font-medium">{usd(b.remainingUSD)}</span>
            <span className="text-[14px] text-ink-2">USD left of {usd(b.capUSD)}</span>
          </p>
          <div className="mt-5 flex h-2 overflow-hidden rounded-[4px] bg-sunk" role="img" aria-label={`${usd(b.capUSD - b.remainingUSD)} of ${usd(b.capUSD)} USD used`}>
            {parts.map((p) => (
              <span key={p.k} className={p.cls} style={{ width: `${(p.v / b.capUSD) * 100}%` }} />
            ))}
          </div>
          <dl className="mt-5 grid gap-3 sm:grid-cols-3">
            {parts.map((p) => (
              <div key={p.k}>
                <dt className="flex items-center gap-2 text-[13px] text-ink-2">
                  <span className={`size-2 rounded-[2px] ${p.cls}`} aria-hidden="true" /> {p.k}
                </dt>
                <dd className="num mt-1 text-[13px]">{price(p.v)} USD</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 border-t line pt-4 text-[13px] text-ink-2">
            ₦{b.budgetNGN.toLocaleString("en-US")} at <span className="num text-[12px]">{b.rateNGN.toLocaleString("en-US")}</span> NGN per USDC
          </p>
        </Panel>

        <Panel title="Rules">
          <dl>
            <Rule k="Signature needed above" v={`${usd(RULES.approvalThresholdUSD)} USD`} />
            <Rule k="Daily budget" v={`₦${RULES.dailyBudgetNGN.toLocaleString("en-US")}`} />
            <Rule k="Supply feed" v={`${RULES.supplyFeeUSD} USD a call`} />
            <Rule k="Buys" v="Ended hours only" />
          </dl>
        </Panel>
      </div>

      <Panel className="mt-4" title="Over budget" action={<span className="num text-[12px] text-muted">{refusals.length}</span>}>
        {refusals.length ? (
          <ul>
            {[...refusals].reverse().map((h) => (
              <li key={h.id} className="flex h-10 items-center justify-between gap-3 border-t line text-[14px] first:border-t-0">
                <span>
                  {dayShort(h.date)}, {hh(h.lagos)}:00
                </span>
                <span className="num text-[12px] text-ink-2">{h.decision.kind === "dirty" && h.decision.refusedPriceUSD !== undefined ? `asked ${price(h.decision.refusedPriceUSD)} USD` : "budget spent"}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">None this week</p>
        )}
      </Panel>
    </>
  );
}

function Rule({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex h-10 items-center justify-between gap-3 border-t line first:border-t-0">
      <dt className="text-[14px] text-ink-2">{k}</dt>
      <dd className="num text-[13px]">{v}</dd>
    </div>
  );
}
