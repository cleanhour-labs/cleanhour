import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Award, Coins, Fingerprint, Gauge, Radio, ScrollText, TriangleAlert, Wallet } from "lucide-react";
import { getNet } from "@/lib/data";
import { apiBase } from "@/lib/agents";
import { TRUST, fetchPlant, plantActivity } from "@/lib/plants";
import { NET_INFO } from "@/lib/network";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { EnsName, LedgerId, PageTitle, Panel, TextLink } from "@/components/ui";
import { Feed, IdRow, Tile } from "@/components/agent-parts";
import { PushToken } from "@/components/my-plants";
import { WithdrawEarnings } from "@/components/money-buttons";

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  return { title: `${(await params).name} seller agent` };
}

const hourLabel = (h: string) => {
  const l = lagosOf(h);
  return `${dayShort(l.date)} ${hh(l.hour)}:00`;
};
const serialList = (s: number[]) => (s.length <= 3 ? s.map((x) => `#${x}`).join(", ") : `#${s[0]}, #${s[1]} and ${s.length - 2} more`);

export default async function PlantPage({ params, searchParams }: { params: Promise<{ name: string }>; searchParams: Promise<{ new?: string }> }) {
  const { name } = await params;
  const isNew = (await searchParams).new === "1";
  const net = await getNet();
  const p = await fetchPlant(net, name);
  if (!p) notFound();
  const explorer = NET_INFO[net].explorer;
  const act = await plantActivity(net, p).catch(() => null);
  const trust = TRUST[p.meter.source];
  const todayDate = lagosOf(new Date().toISOString().slice(0, 13) + "Z").date;
  const today = (act?.readings ?? []).filter((r) => lagosOf(r.hour).date === todayDate).reverse();
  const peak = Math.max(0.001, ...today.map((r) => r.kWh));
  const certs = act?.certificates.reduce((s, c) => s + c.serials.length, 0) ?? 0;
  const earned = act?.sold.reduce((s, x) => s + (Number(x.priceUSD) || 0), 0) ?? 0;

  return (
    <>
      <PageTitle
        live={new Date().toISOString()}
        title={p.name}
        sub={
          <>
            {p.spec.capacityKw} kW {p.spec.tech} plant in {p.spec.place}, Lagos. Meter: <span className={trust.tone}>{trust.label}</span>, {trust.note}.
          </>
        }
        right={<TextLink href="/seller">All sellers</TextLink>}
      />

      {isNew ? (
        <Panel className="enter mb-4">
          <p className="text-[14px]">Your plant&apos;s seller agent is live. Its ENS name takes about 2 minutes; buyers start buying once it resolves. Its first reading shows here within a few minutes after the hour.</p>
          <div className="mt-3">
            <PushToken plant={p.name} api={apiBase(net)} />
          </div>
        </Panel>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile icon={<Radio size={15} strokeWidth={1.6} />} k="Today" v={today.reduce((s, r) => s + r.kWh, 0).toFixed(2)} unit="kWh" sub={`${today.length} hourly readings`} />
        <Tile icon={<Award size={15} strokeWidth={1.6} />} k="Certificates" v={String(certs)} sub={`${act?.sold.length ?? 0} sold`} />
        <Tile icon={<Coins size={15} strokeWidth={1.6} />} k="Earned" v={earned.toFixed(4)} unit="USD" tone="good" sub="paid into its account" />
        <Tile icon={<TriangleAlert size={15} strokeWidth={1.6} />} k="Readings refused" v={String(act?.refused.length ?? 0)} tone={act?.refused.length ? "warn" : undefined} sub="by the issuer's physics check" />
      </div>

      <WithdrawEarnings plant={p.name} net={net} explorer={explorer} />

      <Panel className="mt-4" title="Today, hour by hour" action={<span className="text-[12px] text-muted">Lagos time</span>}>
        {today.length ? (
          <div className="flex h-36 items-end gap-1">
            {Array.from({ length: 24 }, (_, hr) => {
              const r = today.find((x) => lagosOf(x.hour).hour === hr);
              return (
                <div key={hr} className="flex flex-1 flex-col items-center gap-1" title={r ? `${hh(hr)}:00 Lagos: ${r.kWh} kWh` : `${hh(hr)}:00: no reading`}>
                  <div className={`w-full rounded-t-[3px] ${r ? "bg-green" : "bg-ink/10"}`} style={{ height: `${r ? Math.max(3, (r.kWh / peak) * 112) : 3}px` }} />
                  <span className="num text-[10px] text-muted">{hr % 6 === 0 || hr === 23 ? hh(hr) : ""}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[14px] text-muted">No readings yet today. The agent reads a few minutes after every hour.</p>
        )}
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Panel title="Identity">
          <dl>
            <IdRow icon={<Fingerprint size={14} strokeWidth={1.6} />} k="ENS name">
              {p.ens?.status === "done" && p.ens.name ? <EnsName name={p.ens.name} /> : <span className="text-[13px] text-muted">{p.ens?.status === "failed" ? "registration failed, retrying" : "being registered"}</span>}
            </IdRow>
            <IdRow icon={<Wallet size={14} strokeWidth={1.6} />} k="Seller agent account">
              <LedgerId id={p.accounts.seller} kind="account" live />
            </IdRow>
            <IdRow icon={<Gauge size={14} strokeWidth={1.6} />} k="Meter topic">
              <LedgerId id={p.meterTopic} kind="topic" live />
            </IdRow>
            <IdRow icon={<ScrollText size={14} strokeWidth={1.6} />} k="Audit trail">
              <LedgerId id={p.auditTopic} kind="topic" live />
            </IdRow>
          </dl>
        </Panel>
        <Panel title="Certificates" action={<span className="num text-[12px] text-muted">{certs}</span>}>
          {act?.certificates.length ? (
            <ul>
              {act.certificates.slice(0, 8).map((c) => {
                const sold = c.serials.filter((s) => act.sold.some((x) => x.serial === s));
                return (
                  <li key={c.hour + c.serials[0]} className="grid grid-cols-[96px_1fr_auto] items-baseline gap-3 border-t line py-2.5 text-[13px] first:border-t-0">
                    <span className="num text-[12px] text-muted">{hourLabel(c.hour)}</span>
                    <span className="min-w-0 truncate">{serialList(c.serials)}</span>
                    <span className={`text-[12px] ${sold.length ? "text-green" : "text-muted"}`}>{sold.length ? `sold${sold.length < c.serials.length ? ` ${sold.length}` : ""}` : "on offer"}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">None yet. Small hours wait until they are worth the issuer&apos;s fee, then go in one batch.</p>
          )}
        </Panel>
      </div>

      {act?.refused.length ? (
        <Panel className="mt-4" title="Refused by the issuer">
          <ul>
            {act.refused.slice(0, 6).map((r) => (
              <li key={r.hour} className="grid grid-cols-[96px_1fr] gap-3 border-t line py-2.5 text-[13px] first:border-t-0">
                <span className="num text-[12px] text-muted">{hourLabel(r.hour)}</span>
                <span className="text-coral-text">{r.reason}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel className="mt-4" title="What the agent did" action={<span className="num text-[12px] text-muted">{act?.entries.length ?? 0} entries</span>}>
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
          <p className="text-[14px] text-coral-text">Could not read its topics from the mirror node just now.</p>
        )}
        <p className="mt-3 text-[12px] text-muted">
          Explorer: <a className="underline" href={`${explorer}/account/${p.accounts.seller}`} target="_blank" rel="noreferrer">its account on HashScan</a>
        </p>
      </Panel>
    </>
  );
}
