import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { RULES } from "@/lib/config";
import { dayLong, dayShort, hh } from "@/lib/time";
import { allHours, kwh, today, usd } from "@/lib/view";
import { SourcePill } from "@/components/source-pill";
import { Chip, LedgerId, PageTitle, Panel } from "@/components/ui";

export const metadata: Metadata = { title: "Controls" };

export default async function ControlsPage() {
  const data = await getData();
  const day = today(data);
  const b = day.book;
  const live = data.ids !== null;
  const waiting = allHours(data).filter((h) => h.decision.kind === "waiting");
  const refusals = allHours(data).filter((h) => h.decision.kind === "dirty" && h.decision.refusedPriceUSD !== undefined);
  const parts = [
    { k: "Certificates", v: b.purchasesUSD, cls: "bg-ink" },
    { k: "Supply feed fees", v: b.supplyFeesUSD, cls: "bg-leaf" },
    { k: "Base calls (rate, LLM)", v: b.baseCallsUSD, cls: "bg-sun" },
  ];

  return (
    <>
      <PageTitle title="Controls" sub="The limits the buyer cannot cross, and the buys that wait for a person." right={<SourcePill source={data.source} />} />

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title={`Today's budget · ${dayShort(day.date)}`}>
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="font-display text-[44px] leading-none font-semibold">{usd(b.remainingUSD)}</span>
            <span className="num text-[14px] text-ink-2">USD left of {usd(b.capUSD)}</span>
          </p>
          <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-sunk" role="img" aria-label={`${usd(b.capUSD - b.remainingUSD)} of ${usd(b.capUSD)} USD used`}>
            {parts.map((p) => (
              <span key={p.k} className={p.cls} style={{ width: `${(p.v / b.capUSD) * 100}%` }} />
            ))}
          </div>
          <dl className="mt-5 grid gap-3 sm:grid-cols-3">
            {parts.map((p) => (
              <div key={p.k}>
                <dt className="flex items-center gap-2 text-[13px] text-ink-2">
                  <span className={`size-2.5 rounded-full ${p.cls}`} aria-hidden="true" /> {p.k}
                </dt>
                <dd className="num mt-1 text-[15px]">{usd(p.v, 4)} USD</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 border-t line pt-4 text-[14px] leading-6 text-ink-2">
            The budget is set in naira: ₦{b.budgetNGN.toLocaleString("en-US")} a day. Once a day the buyer pays for the USDC to naira rate ({b.rateNGN.toLocaleString("en-US")}{" "}
            today) and sets the treasury&apos;s allowance to {usd(b.capUSD)} USD. The allowance is on chain, so a buy above it fails even if the agent tries.
          </p>
        </Panel>

        <Panel title="Rules">
          <dl className="divide-y line">
            <Rule k="Per-purchase cap" v={`${usd(RULES.approvalThresholdUSD)} USD`} note="Above this, a buy waits for a person's signature" />
            <Rule k="Daily budget" v={`₦${RULES.dailyBudgetNGN.toLocaleString("en-US")}`} note="Certificates, feed fees and Base calls all count" />
            <Rule k="Supply feed" v={`${RULES.supplyFeeUSD} USD a call`} note="Paid to the issuer over x402" />
            <Rule k="Forward buys" v="Never" note="Only an hour that has already ended" />
          </dl>
        </Panel>
      </div>

      <Panel className="mt-4" title="Waiting for your signature" action={<span className="num text-[12px] text-muted">{waiting.length}</span>}>
        {waiting.length ? (
          <ul className="space-y-3">
            {waiting.map((h) =>
              h.decision.kind === "waiting" ? (
                <li key={h.id} className="grid gap-4 rounded-2xl bg-paper p-5 md:grid-cols-[1fr_auto] md:items-center">
                  <div>
                    <p className="flex flex-wrap items-center gap-2 text-[16px] font-medium">
                      <span className="cell cell-waiting size-4" aria-hidden="true" />
                      {dayLong(h.date)}, {hh(h.lagos)}:00 · {h.decision.plant}
                      <Chip>Held</Chip>
                    </p>
                    <p className="num mt-2 text-[13px] text-ink-2">
                      {kwh(h.decision.kWh)} kWh · {usd(h.decision.priceUSD, 6)} USD · schedule <LedgerId id={h.decision.scheduleId} kind="schedule" live={live} />
                    </p>
                    <p className="mt-2 text-[14px] text-ink-2">{h.decision.why}</p>
                  </div>
                  <div className="rounded-2xl bg-ink p-4 text-paper md:max-w-[300px]">
                    <p className="text-[13px] text-paper/70">Sign from the operator console. The vault pays only with two signatures, and yours is the last one it needs.</p>
                    <code className="num mt-2 block rounded-lg bg-paper/10 px-3 py-2 text-[12px]">pnpm approve {h.decision.scheduleId}</code>
                  </div>
                </li>
              ) : null,
            )}
          </ul>
        ) : (
          <p className="text-[14px] text-ink-2">Nothing waits for you.</p>
        )}
      </Panel>

      <Panel className="mt-4" title="Refused for budget, this week" action={<span className="num text-[12px] text-muted">{refusals.length}</span>}>
        {refusals.length ? (
          <ul>
            {[...refusals].reverse().map((h) => (
              <li key={h.id} className="grid grid-cols-[1fr_auto] gap-3 border-t line py-3 first:border-t-0">
                <span className="text-[14px]">
                  {dayShort(h.date)}, {hh(h.lagos)}:00
                  <span className="block text-[13px] text-ink-2">{h.decision.kind === "dirty" ? h.decision.why : ""}</span>
                </span>
                <span className="num text-[13px] text-coral-text">{h.decision.kind === "dirty" ? usd(h.decision.refusedPriceUSD ?? 0, 4) : ""} USD</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-ink-2">No buy was refused for budget this week.</p>
        )}
      </Panel>
    </>
  );
}

function Rule({ k, v, note }: { k: string; v: string; note: string }) {
  return (
    <div className="py-3 first:pt-0">
      <div className="flex justify-between gap-3">
        <dt className="text-[14px] font-medium">{k}</dt>
        <dd className="num text-[14px]">{v}</dd>
      </div>
      <p className="mt-0.5 text-[13px] text-ink-2">{note}</p>
    </div>
  );
}
