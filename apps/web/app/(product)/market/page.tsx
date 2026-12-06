import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightLeft, Gavel, ShoppingBasket, Store } from "lucide-react";
import { getData, getNet } from "@/lib/data";
import { buildMarket, type MarketOffer } from "@/lib/market";
import { marketContext } from "@/lib/market-context";
import { topicSince } from "@/lib/mirror";
import { plantSummaries } from "@/lib/plant-summaries";
import { NET_INFO } from "@/lib/network";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { Suspense } from "react";
import { LedgerId, PageTitle, Panel } from "@/components/ui";
import { FilterBar } from "@/components/market-filters";
import { Tile } from "@/components/agent-parts";
import { PlantCell } from "@/components/plant-cell";

export const metadata: Metadata = { title: "Market" };

type Q = { plant?: string; data?: string; past?: string; buyer?: string; contested?: string };

const at = (iso: string) => {
  const l = lagosOf(`${iso.slice(0, 13)}Z`);
  return `${dayShort(l.date)} ${hh(l.hour)}:${iso.slice(14, 16)}`;
};
const hourOf = (h: string) => {
  const l = lagosOf(h);
  return `${dayShort(l.date)} ${hh(l.hour)}:00`;
};
const usd = (n: number) => n.toFixed(n < 0.01 ? 6 : 4);
const kwhs = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
const left = (expiry: string, now: number) => {
  const m = Math.max(0, Math.round((Date.parse(expiry) - now) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} h` : `${m} min`;
};
/** The trust group of a plant's label, for the filter. */
const trustOf = (label: string) => (/vendor|real meter/i.test(label) ? "vendor" : /self/i.test(label) ? "self" : "simulated");

export default async function MarketPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const net = await getNet();
  const data = await getData();
  const ids = data.ids;
  const now = new Date();
  if (!ids) {
    return (
      <>
        <PageTitle live={new Date().toISOString()} title="Market" />
        <Panel>
          <p className="text-[14px] text-muted">The market topic can&apos;t be read right now (no network ids). Try again in a minute.</p>
        </Panel>
      </>
    );
  }
  const [ctx, summaries, raw] = await Promise.all([marketContext(net, ids), plantSummaries(net), topicSince(net, ids.market, Math.floor(now.getTime() / 1000) - 36 * 3600, 30).catch(() => null)]);
  const m = raw ? buildMarket(raw, { sellers: ctx.sellers, buyers: ctx.buyers }, now) : null;
  const explorer = NET_INFO[net].explorer;
  const label = (plant: string) => summaries.get(plant)?.label ?? "";

  // Hourly matching: a certificate only counts for its own hour, and buyers decide each hour minutes after it ends.
  // So "buyable now" is the last two hours; older unsold offers are shown only on request.
  const cut = `${new Date(now.getTime() - 2 * 3_600_000).toISOString().slice(0, 13)}Z`;
  const live = (m?.open ?? []).filter((o) => o.hour >= cut);
  const past = (m?.open ?? []).filter((o) => o.hour < cut);
  const keep = (o: MarketOffer) => (!q.plant || o.plant === q.plant) && (!q.data || trustOf(label(o.plant)) === q.data);
  const open = (q.past ? [...live, ...past] : live).filter(keep);
  const pool = q.past ? m?.open ?? [] : live;
  const plantsOnOffer = [...new Set(pool.map((o) => o.plant))].sort();
  const byData = (d: string) => pool.filter((o) => trustOf(label(o.plant)) === d).length;
  const buyerNames = [...new Set((m?.trades ?? []).map((t) => ctx.names.get(t.buyer) ?? t.buyer))].sort();
  const trades = (m?.trades ?? []).filter((t) => (!q.contested || t.losers.length > 0) && (!q.buyer || (ctx.names.get(t.buyer) ?? t.buyer) === q.buyer) && (!q.plant || t.offers.some((o) => o.plant === q.plant)));

  // Offers grouped by hour, plant and price: one line for "8 x 100 kWh solar-sim at 0.30", expandable.
  const groups = new Map<string, MarketOffer[]>();
  for (const o of open) {
    const k = `${o.hour}|${o.plant}|${o.askUSD}|${o.rule}`;
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  const rows = [...groups.values()];
  const SHOW = 12;
  const day = m?.trades.filter((t) => now.getTime() - Date.parse(t.at) < 86_400_000) ?? [];
  const plantName = (p: string) => (summaries.get(p) ? <PlantCell p={summaries.get(p)!}>{p}</PlantCell> : p);
  const buyerLink = (acct: string) => {
    const h = ctx.buyerHref(acct);
    const n = ctx.names.get(acct) ?? acct;
    return h ? (
      <Link href={h} className="underline decoration-ink/15 underline-offset-4 hover:decoration-ink/60">
        {n}
      </Link>
    ) : (
      <span>{n}</span>
    );
  };

  const GroupRow = ({ g }: { g: MarketOffer[] }) => {
    const o = g[0];
    const total = g.reduce((t, x) => t + x.kWh, 0);
    return (
      <li className="border-t line first:border-t-0">
        <details className="group">
          <summary className="grid cursor-pointer list-none grid-cols-2 items-baseline gap-x-4 gap-y-1 px-1 py-2.5 text-[13px] md:grid-cols-[96px_1.4fr_1.2fr_110px_150px_70px]">
            <span className="num text-[12px] text-muted">{hourOf(o.hour)}</span>
            <span>
              {plantName(o.plant)} {g.length > 1 ? <span className="num ml-1 rounded-full bg-paper px-1.5 text-[11px] text-ink-2">× {g.length}</span> : <span className="num ml-1 text-[11px] text-muted">#{o.serial}</span>}
            </span>
            <span className="truncate text-[12px] text-muted">{label(o.plant)}</span>
            <span className="num text-[12px] md:text-right">{kwhs(total)} kWh</span>
            <span className="num text-[12px] whitespace-nowrap md:text-right">
              {usd(o.askUSD)}
              {g.length > 1 ? " each" : " USD"}
              {o.rule === "scarce" ? <span className="ml-1 rounded-full bg-coral-wash px-1.5 text-[10px] text-coral-text">scarce</span> : null}
            </span>
            <span className="num text-[12px] text-muted md:text-right">{left(o.expiry, now.getTime())}</span>
          </summary>
          <ul className="mb-2 ml-1 flex flex-wrap gap-1.5 md:ml-[112px]">
            {g.map((x) => (
              <li key={x.offerId}>
                <Link href={`/certificates/${x.serial}`} className="num inline-flex rounded-[6px] border line px-2 py-0.5 text-[11px] text-ink-2 hover:bg-paper hover:text-ink">
                  #{x.serial} · {kwhs(x.kWh)} kWh
                </Link>
              </li>
            ))}
          </ul>
        </details>
      </li>
    );
  };

  return (
    <>
      <PageTitle
        live={new Date().toISOString()}
        title="Market"
        sub={<>Every offer, bid and sale between the agents, read live from the market topic on Hedera {net}. Buyers bid; each certificate goes to the highest bid in a 30-second window.</>}
        right={<LedgerId id={ids.market} kind="topic" live />}
      />

      {!m ? (
        <Panel>
          <p className="text-[14px] text-coral-text">The market topic could not be read from the mirror node just now.</p>
        </Panel>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile icon={<Store size={15} strokeWidth={1.6} />} k="Buyable now" v={String(live.length)} sub={`${kwhs(live.reduce((t, o) => t + o.kWh, 0))} kWh from the last two hours`} />
            <Tile icon={<ArrowRightLeft size={15} strokeWidth={1.6} />} k="Trades, 24 h" v={String(day.length)} sub={`${usd(day.reduce((t, x) => t + x.paidUSD, 0))} USD paid`} tone="good" />
            <Tile icon={<Gavel size={15} strokeWidth={1.6} />} k="Contested sales" v={String(m.contests)} sub="certificates two or more buyers bid for" tone={m.contests ? "warn" : undefined} />
            <Tile icon={<ShoppingBasket size={15} strokeWidth={1.6} />} k="Bids placed" v={String(m.bids)} sub="in the last 36 hours" />
          </div>

          <Panel className="mt-4" title={q.past ? "Open offers, including past hours" : "Buyable now"} action={<span className="num text-[12px] text-muted">{open.length} offers</span>}>
            <p className="-mt-2 mb-4 text-[13px] text-muted">
              Certified hours on sale. A certificate only counts for its own hour, so buyer agents buy each hour a few minutes after it ends; offers expire 2 hours later. {past.length ? `${past.length} unsold offers from earlier hours are hidden.` : ""}
            </p>
            <Suspense>
              <FilterBar
                segment={{
                  param: "data",
                  options: [
                    { value: "", label: "All", count: pool.length },
                    { value: "vendor", label: "Vendor-verified", dot: "green", count: byData("vendor") },
                    { value: "self", label: "Self-reported", dot: "coral", count: byData("self") },
                    { value: "simulated", label: "Simulated", dot: "muted", count: byData("simulated") },
                  ],
                }}
                selects={[{ param: "plant", label: "All plants", options: plantsOnOffer.map((p) => ({ value: p, label: p, count: pool.filter((o) => o.plant === p).length })) }]}
                switches={[{ param: "past", label: `Include unsold past hours (${past.length})`, value: "1" }]}
              />
            </Suspense>
            {rows.length ? (
              <>
                <div className="hidden grid-cols-[96px_1.4fr_1.2fr_110px_150px_70px] gap-x-4 px-1 pb-2 text-[11px] text-muted md:grid">
                  <span>Hour (Lagos)</span>
                  <span>Plant</span>
                  <span>Meter data</span>
                  <span className="text-right">Energy</span>
                  <span className="text-right">Asking</span>
                  <span className="text-right">Expires</span>
                </div>
                <ul>
                  {rows.slice(0, SHOW).map((g) => (
                    <GroupRow key={g[0].offerId} g={g} />
                  ))}
                </ul>
                {rows.length > SHOW ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[13px] text-ink-2">Show {rows.length - SHOW} more groups</summary>
                    <ul>
                      {rows.slice(SHOW).map((g) => (
                        <GroupRow key={g[0].offerId} g={g} />
                      ))}
                    </ul>
                  </details>
                ) : null}
                <p className="mt-3 text-[12px] text-muted">Offers for the same hour, plant and price are grouped; open a group to see its certificates.</p>
              </>
            ) : (
              <p className="text-[14px] text-muted">Nothing on offer for this filter.</p>
            )}
          </Panel>

          <Panel className="mt-4" title="Recent trades" action={<span className="num text-[12px] text-muted">{trades.length}</span>}>
            <Suspense>
              <FilterBar
                segment={{ param: "contested", options: [{ value: "", label: "All trades", count: m.trades.length }, { value: "1", label: "Contested", dot: "coral", count: m.contests }] }}
                selects={[{ param: "buyer", label: "Any buyer", options: buyerNames.map((b) => ({ value: b, label: b })) }]}
              />
            </Suspense>
            {trades.length ? (
              <>
                <ul>
                  {trades.slice(0, 10).map((t) => (
                    <TradeRow key={`${t.at}-${t.buyer}`} t={t} />
                  ))}
                </ul>
                {trades.length > 10 ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[13px] text-ink-2">Show {trades.length - 10} more trades</summary>
                    <ul>
                      {trades.slice(10, 80).map((t) => (
                        <TradeRow key={`${t.at}-${t.buyer}`} t={t} />
                      ))}
                    </ul>
                  </details>
                ) : null}
              </>
            ) : (
              <p className="text-[14px] text-muted">No trades for this filter in the last 36 hours.</p>
            )}
            <p className="mt-3 text-[12px] text-muted">
              Messages count only from agents&apos; own accounts (who paid for each message on Hedera).{" "}
              <a className="underline" href={`${explorer}/topic/${ids.market}`} target="_blank" rel="noreferrer">
                The raw topic on HashScan
              </a>
              .
            </p>
          </Panel>
        </>
      )}
    </>
  );

  function TradeRow({ t }: { t: NonNullable<typeof m>["trades"][number] }) {
    const over = t.askUSD > 0 ? Math.round(((t.paidUSD - t.askUSD) / t.askUSD) * 100) : 0;
    const first = t.offers[0];
    return (
      <li className="grid gap-1 border-t line py-2.5 text-[13px] first:border-t-0 md:grid-cols-[110px_1fr_auto] md:items-baseline md:gap-4">
        <span className="num text-[12px] text-muted">{at(t.at)}</span>
        <span className="min-w-0">
          {buyerLink(t.buyer)} bought{" "}
          {first ? (
            <>
              {plantName(first.plant)}{" "}
              <Link href={`/certificates/${first.serial}`} className="num text-[12px] text-muted underline decoration-ink/15 underline-offset-4 hover:text-ink">
                #{first.serial}
              </Link>{" "}
              <span className="text-muted">{hourOf(first.hour)}</span>
            </>
          ) : null}
          {t.offers.length > 1 ? <span className="text-muted"> and {t.offers.length - 1} more</span> : null}
          {t.losers.length ? (
            <span className="mt-0.5 block truncate text-[12px] text-coral-text">
              contested: {t.losers.map((l) => `${ctx.names.get(l.buyer) ?? l.buyer}${l.bidUSD !== null ? ` bid ${usd(l.bidUSD)}` : ""}`).join(", ")} lost
            </span>
          ) : null}
        </span>
        <span className="num text-[12px] md:text-right">
          {usd(t.paidUSD)} USD{over > 0 ? <span className="ml-1 text-green">+{over}%</span> : null}
          <span className="block text-[11px] text-muted">{kwhs(t.kWh)} kWh</span>
        </span>
      </li>
    );
  }
}
