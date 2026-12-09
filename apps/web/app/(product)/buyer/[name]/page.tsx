import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Award, Coins, Fingerprint, KeyRound, Landmark, Leaf, ListChecks, PenLine, ScrollText, Wallet } from "lucide-react";
import { getNet } from "@/lib/data";
import { agentActivity, fetchAgent, type Purchase } from "@/lib/agents";
import { NET_INFO } from "@/lib/network";
import { lagosOf, hh, dayShort } from "@/lib/time";
import { EnsName, LedgerId, PageTitle, Panel, TextLink } from "@/components/ui";
import { Feed, IdRow, Tile } from "@/components/agent-parts";
import { HashPackApprove, PrivyApprove } from "@/components/privy-approve";
import { RetireAgent, SpendingLimit } from "@/components/money-buttons";
import { hbarBalance, LOW_HBAR } from "@/lib/mirror";

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  return { title: `${(await params).name} buyer agent` };
}

const when = (iso: string) => {
  const l = lagosOf(`${iso.slice(0, 13)}Z`);
  return `${dayShort(l.date)} ${hh(l.hour)}:${iso.slice(14, 16)}`;
};
const hourLabel = (h?: string) => {
  if (!h) return "";
  const l = lagosOf(h);
  return `${dayShort(l.date)} ${hh(l.hour)}:00`;
};
/** #12, #13 and 4 more: keeps long bundles to one line. */
const serialList = (s: number[]) => (s.length <= 3 ? s.map((x) => `#${x}`).join(", ") : `#${s[0]}, #${s[1]} and ${s.length - 2} more`);

function PurchaseRow({ p, explorer }: { p: Purchase; explorer: string }) {
  return (
    <li className="grid grid-cols-[96px_1fr_auto] items-baseline gap-3 border-t line py-2.5 text-[13px] first:border-t-0">
      <span className="num text-[12px] text-muted">{hourLabel(p.hour) || when(p.at)}</span>
      <span className="min-w-0 truncate">
        {serialList(p.serials)}
        <span className="ml-2 text-[12px] text-muted">{p.retired ? "retired for you" : "held, retiring"}</span>
      </span>
      <span className="num text-[12px]">
        {p.tx ? (
          <a href={`${explorer}/transaction/${p.tx}`} target="_blank" rel="noreferrer" className="underline decoration-ink/20 underline-offset-4 hover:decoration-ink/60">
            {p.priceUSD} USD
          </a>
        ) : (
          `${p.priceUSD} USD`
        )}
      </span>
    </li>
  );
}

export default async function AgentPage({ params, searchParams }: { params: Promise<{ name: string }>; searchParams: Promise<{ new?: string }> }) {
  const { name } = await params;
  const isNew = (await searchParams).new === "1";
  const net = await getNet();
  const a = await fetchAgent(net, name);
  if (!a) notFound();
  const explorer = NET_INFO[net].explorer;
  const act = await agentActivity(net, a).catch(() => null);
  const live = true;
  const hbar = a.custody === "owner" && a.accounts.buyer && a.status !== "retired" ? await hbarBalance(net, a.accounts.buyer).catch(() => null) : null;
  const lowHbar = hbar != null && hbar < LOW_HBAR;
  const certs = act ? act.purchases.reduce((s, p) => s + p.serials.length, 0) : 0;
  const waiting = act?.waiting.filter((w) => !w.approved) ?? [];
  const spent = act?.today ? (Number(act.today.capUSD) - Number(act.today.remainingUSD)).toFixed(2) : "0.00";
  const shown = act?.purchases.slice(0, 6) ?? [];
  const more = act?.purchases.slice(6) ?? [];

  return (
    <>
      <PageTitle
        live={new Date().toISOString()}
        title={a.name}
        sub={
          <>
            Buyer agent on Hedera {net}{a.custody === "owner" ? ", paid from its owner's own wallet" : ""}. Buys {a.rules.load.baseKwh} kWh of clean electricity every hour
            {a.rules.load.jobs.length ? ` plus ${a.rules.load.jobs.map((j) => j.id).join(" and ")}` : ""}, up to ₦{a.rules.budgetNGN.toLocaleString("en-US")} a day.
          </>
        }
        right={<TextLink href="/buyer">All buyer agents</TextLink>}
      />

      {isNew ? (
        <Panel className="enter mb-4">
          <p className="text-[14px]">
            {a.custody === "owner"
              ? "Your agent is live. It spends from the USDC allowance you gave it, never more than your daily budget, and starts with the hour that just ended: its first purchase shows up here within a few minutes."
              : `Your agent is live. It was funded with ${a.fundedUSD ?? "?"} test USD and starts with the hour that just ended: its first purchase shows up here within a few minutes.`}
          </p>
        </Panel>
      ) : null}

      {lowHbar ? (
        <Panel className="mb-4 border-coral-text/40">
          <p className="text-[14px] text-coral-text">
            {a.name} is low on HBAR for its own network fees: {hbar!.toFixed(2)} HBAR left. It pays about 1 to 2 HBAR a day, and when it runs out it stops buying.
          </p>
          <p className="mt-1 text-[13px] text-muted">
            Send it a few HBAR from your wallet to <span className="num">{a.accounts.buyer}</span>. Or retire it below and get back whatever is left.
          </p>
        </Panel>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile icon={<Leaf size={15} strokeWidth={1.6} />} k="Clean hours" v={String(act?.clean ?? 0)} unit={`of ${act?.decided ?? 0}`} tone="good" sub="hours fully covered by certificates" />
        <Tile icon={<Coins size={15} strokeWidth={1.6} />} k="Spent today" v={spent} unit="USD" sub={act?.today ? `of a ${act.today.capUSD} USD cap (₦${a.rules.budgetNGN.toLocaleString("en-US")})` : "the cap is set at the start of its day"} />
        <Tile icon={<Award size={15} strokeWidth={1.6} />} k="Certificates bought" v={String(certs)} sub={`${act?.retiredCount ?? 0} retired in your name`} />
        <Tile icon={<PenLine size={15} strokeWidth={1.6} />} k="Waiting for you" v={String(waiting.length)} tone={waiting.length ? "warn" : undefined} sub={`buys above ${a.rules.approvalThresholdUSD} USD`} />
      </div>

      <Panel className="mt-4" title="Large buys awaiting your approval" action={<span className="num text-[12px] text-muted">{waiting.length}</span>}>
        {waiting.length ? (
          <ul className="grid gap-4">
            {waiting.map((w) => (
              <li key={w.scheduleId} className="flex flex-wrap items-center justify-between gap-4 border-t line pt-4 first:border-t-0 first:pt-0">
                <div className="text-[14px]">
                  <p>
                    {w.certificates} certificate{w.certificates === 1 ? "" : "s"}, {w.kWh} kWh for {hourLabel(w.hour)} Lagos: <span className="fig">{w.priceUSD} USD</span>
                  </p>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Paid from your vault once you sign. Schedule <LedgerId id={w.scheduleId} kind="schedule" live={live} />
                  </p>
                </div>
                {a.approverAccount ? (
                  <HashPackApprove agent={a.name} scheduleId={w.scheduleId} account={a.approverAccount} net={net} explorer={explorer} />
                ) : (
                  <PrivyApprove agent={a.name} scheduleId={w.scheduleId} explorer={explorer} />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">Nothing waiting. Buys under {a.rules.approvalThresholdUSD} USD go through on their own.</p>
        )}
      </Panel>

      {a.custody === "owner" ? <SpendingLimit agent={a.name} net={net} explorer={explorer} /> : null}
      <RetireAgent agent={a.name} ownerFunded={a.custody === "owner"} explorer={explorer} />

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Panel title="Identity and money">
          <dl>
            <IdRow icon={<Fingerprint size={14} strokeWidth={1.6} />} k="ENS name">
              {a.ens?.status === "done" && a.ens.name ? <EnsName name={a.ens.name} /> : <span className="text-[13px] text-muted">{a.ens?.status === "failed" ? "registration failed, retrying" : "being registered"}</span>}
            </IdRow>
            <IdRow icon={<Wallet size={14} strokeWidth={1.6} />} k="Agent account">
              <LedgerId id={a.accounts.buyer} kind="account" live={live} />
            </IdRow>
            {a.custody === "owner" ? (
              <IdRow icon={<Landmark size={14} strokeWidth={1.6} />} k="Pays from (your account, by allowance)">
                <LedgerId id={a.accounts.treasury} kind="account" live={live} />
              </IdRow>
            ) : (
              <>
                <IdRow icon={<Landmark size={14} strokeWidth={1.6} />} k="Treasury (daily allowance)">
                  <LedgerId id={a.accounts.treasury} kind="account" live={live} />
                </IdRow>
                <IdRow icon={<KeyRound size={14} strokeWidth={1.6} />} k="Vault (agent + your wallet)">
                  <LedgerId id={a.accounts.vault} kind="account" live={live} />
                </IdRow>
              </>
            )}
            <IdRow icon={<Fingerprint size={14} strokeWidth={1.6} />} k={a.approverAccount ? "Approves large buys (your HashPack)" : "Your approver key (Privy wallet)"}>
              {a.approverAccount ? (
                <LedgerId id={a.approverAccount} kind="account" live={live} />
              ) : (
                <span className="num text-[12px]" title={a.approverKey}>
                  {a.approverKey.slice(0, 10)}…{a.approverKey.slice(-6)}
                </span>
              )}
            </IdRow>
            <IdRow icon={<ScrollText size={14} strokeWidth={1.6} />} k="Audit trail">
              <LedgerId id={a.auditTopic} kind="topic" live={live} />
            </IdRow>
          </dl>
        </Panel>
        <Panel title="Rules">
          <dl>
            <IdRow icon={<Coins size={14} strokeWidth={1.6} />} k="Daily budget">
              ₦{a.rules.budgetNGN.toLocaleString("en-US")}, a hard cap
            </IdRow>
            <IdRow icon={<PenLine size={14} strokeWidth={1.6} />} k="Asks you above">
              {a.rules.approvalThresholdUSD} USD
            </IdRow>
            <IdRow icon={<Coins size={14} strokeWidth={1.6} />} k="Bids up to">
              at most {a.rules.bidPremiumPct ?? 10}% over asking, only when buyers compete
            </IdRow>
            <IdRow icon={<Leaf size={14} strokeWidth={1.6} />} k="Base load">
              {a.rules.load.baseKwh} kWh every hour
            </IdRow>
            {a.rules.load.jobs.map((j) => (
              <IdRow key={j.id} icon={<ListChecks size={14} strokeWidth={1.6} />} k={`Job: ${j.id}`}>
                {j.kWh} kWh, {j.hours} h, between {hh(j.earliest)}:00 and {hh(j.deadline)}:59 Lagos
              </IdRow>
            ))}
          </dl>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Panel title="Certificates bought" action={<span className="num text-[12px] text-muted">{certs}</span>}>
          {shown.length ? (
            <>
              <ul>
                {shown.map((p) => (
                  <PurchaseRow key={`${p.at}-${p.serials[0]}`} p={p} explorer={explorer} />
                ))}
              </ul>
              {more.length ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[13px] text-ink-2">Show {more.length} earlier</summary>
                  <ul>
                    {more.map((p) => (
                      <PurchaseRow key={`${p.at}-${p.serials[0]}`} p={p} explorer={explorer} />
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          ) : (
            <p className="text-[14px] text-muted">None yet. The agent acts a few minutes after every hour.</p>
          )}
        </Panel>
        <Panel title="What the agent did" action={<span className="num text-[12px] text-muted">{act?.entries.length ?? 0} entries</span>}>
          {act ? (
            <>
              <Feed entries={act.entries} limit={10} />
              {act.entries.length > 10 ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[13px] text-ink-2">Show all {act.entries.length}</summary>
                  <Feed entries={act.entries} limit={200} />
                </details>
              ) : null}
            </>
          ) : (
            <p className="text-[14px] text-coral-text">Could not read the audit trail from the mirror node just now.</p>
          )}
        </Panel>
      </div>
    </>
  );
}
