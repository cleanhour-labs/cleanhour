import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { RULES } from "@/lib/config";
import { dayLong, dayShort, hh } from "@/lib/time";
import { allHours, kwh, price, today, usd } from "@/lib/view";
import { CircleCheck, Clock, Hourglass, PenLine, Radio, Wallet } from "lucide-react";
import { LedgerId, PageTitle, Panel } from "@/components/ui";
import { CopyCode } from "@/components/copy-code";
import { Approvals } from "@/components/approvals";
import { GovernancePanel } from "@/components/governance-panel";

export const metadata: Metadata = { title: "Controls" };

export default async function ControlsPage() {
  const data = await getData();
  const day = today(data);
  const b = day.book;
  const live = data.ids !== null;
  const waiting = allHours(data).filter((h) => h.decision.kind === "waiting");
  const refusals = allHours(data).filter((h) => h.decision.kind === "dirty" && h.decision.overBudget);
  const parts = [
    { k: "Certificates", v: b.purchasesUSD, cls: "bg-green" },
    { k: "Supply feed", v: b.supplyFeesUSD, cls: "bg-sun" },
    { k: "Base calls", v: b.baseCallsUSD, cls: "bg-leaf" },
  ];
  const used = b.capUSD ? Math.round(((b.capUSD - b.remainingUSD) / b.capUSD) * 100) : 0;
  const tight = used >= 80;

  return (
    <>
      <PageTitle title="Controls" sub={dayLong(day.date)} />

      <Panel className="enter" title="Awaiting your signature" action={<span className="num text-[12px] text-muted">{waiting.length}</span>}>
        <Approvals data={data} />
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Today's budget">
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="fig text-[40px] leading-none font-medium">{usd(b.remainingUSD)}</span>
            <span className="text-[14px] text-ink-2">USD left of {usd(b.capUSD)}</span>
            <span className={`num ml-auto rounded-full px-2.5 py-1 text-[12px] ${tight ? "bg-coral-wash text-coral-text" : "bg-green-wash text-green"}`}>{used}% used</span>
          </p>
          <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-sunk" role="img" aria-label={`${usd(b.capUSD - b.remainingUSD)} of ${usd(b.capUSD)} USD used`}>
            {parts.map((p, i) => (
              <span key={p.k} className={`bar-x ${p.cls}`} style={{ width: `${(p.v / b.capUSD) * 100}%`, animationDelay: `${i * 120}ms` }} />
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
          <p className="mt-5 flex items-center gap-2 border-t line pt-4 text-[13px] text-ink-2">
            <Wallet size={14} strokeWidth={1.6} aria-hidden="true" />₦{b.budgetNGN.toLocaleString("en-US")} at <span className="num text-[12px]">{b.rateNGN.toLocaleString("en-US")}</span> NGN per USDC
          </p>
        </Panel>

        <Panel title="Rules">
          <dl>
            <Rule icon={<PenLine size={14} strokeWidth={1.6} />} k="Signature needed above" v={`${usd(RULES.approvalThresholdUSD)} USD`} />
            <Rule icon={<Wallet size={14} strokeWidth={1.6} />} k="Daily budget" v={`₦${b.budgetNGN.toLocaleString("en-US")}`} />
            <Rule icon={<Radio size={14} strokeWidth={1.6} />} k="Supply feed" v={`${RULES.supplyFeeUSD} USD a call`} />
            <Rule icon={<Clock size={14} strokeWidth={1.6} />} k="Buys" v="Ended hours only" />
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
          <p className="flex items-center gap-2 text-[14px] text-muted">
            <CircleCheck size={16} strokeWidth={1.6} className="text-green" aria-hidden="true" /> None this week: every buy fitted the budget
          </p>
        )}
      </Panel>

      <GovernancePanel />
    </>
  );
}

function Rule({ icon, k, v }: { icon: React.ReactNode; k: string; v: string }) {
  return (
    <div className="flex h-11 items-center justify-between gap-3 border-t line first:border-t-0">
      <dt className="flex items-center gap-2.5 text-[14px] text-ink-2">
        <span className="grid size-7 place-items-center rounded-[8px] bg-sunk text-ink-2" aria-hidden="true">
          {icon}
        </span>
        {k}
      </dt>
      <dd className="num text-[13px]">{v}</dd>
    </div>
  );
}
