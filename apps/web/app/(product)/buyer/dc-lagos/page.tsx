import type { Metadata } from "next";
import Link from "next/link";
import { Award, Ban, Coins, Fingerprint, KeyRound, Landmark, Leaf, ScrollText, ShieldCheck, Wallet } from "lucide-react";
import { getData } from "@/lib/data";
import { RULES } from "@/lib/config";
import { dayLong, dayShort, hh, lagosOf } from "@/lib/time";
import { allHours, kwh, price, tally, today, usd } from "@/lib/view";
import { EnsName, LedgerId, PageTitle, Panel, TextLink } from "@/components/ui";
import { Approvals, waitingHours } from "@/components/approvals";
import { Feed, IdRow, Tile } from "@/components/agent-parts";

export const metadata: Metadata = { title: "dc-lagos buyer agent" };

export default async function BuyerPage() {
  const data = await getData();
  const day = today(data);
  const b = day.book;
  const live = data.ids !== null;
  const t = tally(day.hours);
  const week = allHours(data);
  const bought = data.certificates.filter((c) => c.sale).sort((x, y) => y.serial - x.serial);
  const refused = week.reduce((s, h) => s + h.refused.length, 0);
  const budgetStops = week.filter((h) => h.decision.kind === "dirty" && h.decision.overBudget).length;
  const a = data.ids?.accounts;

  return (
    <>
      <PageTitle
        title="dc-lagos"
        sub={
          <>
            Buys clean electricity for a Lagos data centre, one hour at a time, inside a daily budget. {dayLong(day.date)}.
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile icon={<Leaf size={15} strokeWidth={1.6} />} k="Clean hours today" v={`${t.clean}`} unit={`of ${t.decided}`} tone="good" sub={`${t.waiting} waiting, ${t.dirty} dirty`} />
        <Tile icon={<Coins size={15} strokeWidth={1.6} />} k="Spent today" v={usd(b.capUSD - b.remainingUSD)} unit="USD" sub={`of a ${usd(b.capUSD)} USD cap (₦${b.budgetNGN.toLocaleString("en-US")})`} />
        <Tile icon={<Award size={15} strokeWidth={1.6} />} k="Certificates bought" v={String(bought.length)} sub="this week, each retired for its hour" />
        <Tile icon={<Ban size={15} strokeWidth={1.6} />} k="Offers refused" v={String(refused)} tone={refused ? "warn" : undefined} sub={`${budgetStops} budget stop${budgetStops === 1 ? "" : "s"} this week`} />
      </div>

      <Panel className="enter mt-4" title="Large buys awaiting the owner" action={<span className="num text-[12px] text-muted">{waitingHours(data).length}</span>}>
        <Approvals data={data} />
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Panel title="Identity and money">
          <dl>
            <IdRow icon={<Fingerprint size={14} strokeWidth={1.6} />} k="ENS name">
              {data.ids?.ens ? <EnsName name={data.ids.ens.buyer} /> : "dc-lagos"}
            </IdRow>
            <IdRow icon={<Wallet size={14} strokeWidth={1.6} />} k="Agent account">
              {a ? <LedgerId id={a.buyer} kind="account" live={live} /> : "-"}
            </IdRow>
            <IdRow icon={<Landmark size={14} strokeWidth={1.6} />} k="Treasury (pays spot buys)">
              {a?.treasury ? <LedgerId id={a.treasury} kind="account" live={live} /> : "-"}
            </IdRow>
            <IdRow icon={<KeyRound size={14} strokeWidth={1.6} />} k="Vault (pays large buys, 2 of 2)">
              {data.approver ? <LedgerId id={data.approver.vault} kind="account" live={live} /> : "agent + owner key"}
            </IdRow>
            <IdRow icon={<ShieldCheck size={14} strokeWidth={1.6} />} k="Owner's wallet (approves)">
              {data.approver ? <LedgerId id={data.approver.wallet} kind="account" live={live} /> : "a key in the operator console"}
            </IdRow>
            <IdRow icon={<ScrollText size={14} strokeWidth={1.6} />} k="Audit topic">
              {data.ids ? <LedgerId id={data.ids.audit.buyer} kind="topic" live={live} /> : "-"}
            </IdRow>
          </dl>
        </Panel>

        <Panel title="Its rules" action={<TextLink href="/controls">Controls</TextLink>}>
          <ul className="space-y-2.5 text-[14px]">
            <li>
              <span className="text-ink-2">Daily budget</span> ₦{b.budgetNGN.toLocaleString("en-US")}, turned into a {usd(b.capUSD)} USD cap with a paid rate call ({b.rateNGN.toLocaleString("en-US")} NGN per USDC today).
            </li>
            <li>
              <span className="text-ink-2">Approval</span> any hour above {usd(RULES.approvalThresholdUSD)} USD waits for the owner&apos;s wallet; below it the agent buys alone.
            </li>
            <li>
              <span className="text-ink-2">Checks every offer</span> on the ledger: the certificate exists, is unsold, matches its plant and hour, and is physically possible for the weather. Notes in offers are data, never instructions.
            </li>
            <li>
              <span className="text-ink-2">Moves flexible jobs</span> to cleaner hours:{" "}
              {day.shifts.length ? day.shifts.map((s) => `${s.job} ${s.from} → ${s.to}`).join(", ") : "none moved today"}.
            </li>
            <li>
              <span className="text-ink-2">Retires</span> what it buys for the hour it covers, so a certificate is never counted twice.
            </li>
          </ul>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Panel title="Latest purchases" action={<TextLink href="/certificates?view=retired">All</TextLink>}>
          {bought.length ? (
            <ul>
              {bought.slice(0, 10).map((c) => {
                const l = lagosOf(c.hour);
                return (
                  <li key={c.serial} className="border-t line first:border-t-0">
                    <Link href={`/certificates/${c.serial}`} className="-mx-2 grid h-10 grid-cols-[60px_1fr_auto_auto_64px] items-center gap-3 rounded-[8px] px-2 text-[13px] transition-colors hover:bg-paper">
                      <span className="num text-[12px]">#{c.serial}</span>
                      <span className="truncate text-ink-2">
                        {c.plant} · {dayShort(l.date)} {hh(l.hour)}:00
                      </span>
                      <span className="num text-[12px]">{kwh(c.kWh)} kWh</span>
                      <span className="num text-[12px]">{price(c.sale!.priceUSD)}</span>
                      <span className={`text-right text-[12px] ${c.burnTx ? "text-green" : "text-ink"}`}>{c.burnTx ? "Retired" : "Held"}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">No purchases yet.</p>
          )}
        </Panel>
        <Panel title="What it did" action={<TextLink href="/audit?t=buyer">Audit</TextLink>}>
          <Feed entries={data.audit.filter((e) => e.topic === "buyer" && e.type !== "book")} />
        </Panel>
      </div>
    </>
  );
}
