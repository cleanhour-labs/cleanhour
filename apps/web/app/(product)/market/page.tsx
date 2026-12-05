import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightLeft, Gavel, ShoppingBasket, Store } from "lucide-react";
import { getData, getNet } from "@/lib/data";
import { fetchAgents } from "@/lib/agents";
import { fetchPlants } from "@/lib/plants";
import { buildMarket, type MarketOffer } from "@/lib/market";
import { topicSince } from "@/lib/mirror";
import { plantSummaries } from "@/lib/plant-summaries";
import { NET_INFO } from "@/lib/network";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { LedgerId, PageTitle, Panel } from "@/components/ui";
import { Tile } from "@/components/agent-parts";
import { PlantCell } from "@/components/plant-cell";

export const metadata: Metadata = { title: "Market" };

const at = (iso: string) => {
  const l = lagosOf(`${iso.slice(0, 13)}Z`);
  return `${dayShort(l.date)} ${hh(l.hour)}:${iso.slice(14, 16)}`;
};
const hourOf = (h: string) => {
  const l = lagosOf(h);
  return `${dayShort(l.date)} ${hh(l.hour)}:00`;
};
const usd = (n: number) => n.toFixed(n < 0.01 ? 6 : 4);
const left = (expiry: string, now: number) => {
  const m = Math.max(0, Math.round((Date.parse(expiry) - now) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} h` : `${m} min`;
};

export default async function MarketPage() {
  const net = await getNet();
  const data = await getData();
  const ids = data.ids;
  const now = new Date();
  if (!ids) {
    return (
      <>
        <PageTitle title="Market" />
        <Panel>
          <p className="text-[14px] text-muted">The market topic can&apos;t be read right now (no network ids). Try again in a minute.</p>
        </Panel>
      </>
    );
  }
  const [agents, plants, summaries, raw] = await Promise.all([
    fetchAgents(net).catch(() => null),
    fetchPlants(net).catch(() => null),
    plantSummaries(net),
    topicSince(net, ids.market, Math.floor(now.getTime() / 1000) - 36 * 3600, 30).catch(() => null),
  ]);
  const names = new Map<string, string>([[ids.accounts.buyer, "dc-lagos"], [ids.accounts.seller, "fleet seller"]]);
  if (ids.accounts.battery) names.set(ids.accounts.battery, "battery-sim");
  for (const a of agents ?? []) names.set(a.accounts.buyer, a.name);
  for (const p of plants ?? []) names.set(p.accounts.seller, p.name);
  const sellers = new Set([ids.accounts.seller, ...(ids.accounts.battery ? [ids.accounts.battery] : []), ...(plants ?? []).map((p) => p.accounts.seller)]);
  const buyers = new Set([ids.accounts.buyer, ...(ids.accounts.battery ? [ids.accounts.battery] : []), ...(agents ?? []).map((a) => a.accounts.buyer)]);
  const m = raw ? buildMarket(raw, { sellers, buyers }, now) : null;
  const explorer = NET_INFO[net].explorer;
  const buyerLink = (acct: string) => {
    const n = names.get(acct);
    if (!n) return <span className="num text-[12px]">{acct}</span>;
    return (
      <Link href={n === "dc-lagos" ? "/buyer/dc-lagos" : `/buyer/${n}`} className="underline decoration-ink/15 underline-offset-4 hover:decoration-ink/60">
        {n}
      </Link>
    );
  };
  const plantName = (o: MarketOffer) => (summaries.get(o.plant) ? <PlantCell p={summaries.get(o.plant)!}>{o.plant}</PlantCell> : o.plant);
  const trust = (plant: string) => summaries.get(plant)?.label ?? "";
  const openKwh = m?.open.reduce((t, o) => t + o.kWh, 0) ?? 0;
  const day = m?.trades.filter((t) => now.getTime() - Date.parse(t.at) < 86_400_000) ?? [];
  const shown = m?.open.slice(0, 25) ?? [];
  const rest = m?.open.slice(25) ?? [];

  const OfferRow = ({ o }: { o: MarketOffer }) => (
    <li className="grid grid-cols-2 items-baseline gap-x-4 gap-y-1 border-t line px-1 py-2.5 text-[13px] first:border-t-0 md:grid-cols-[96px_1.3fr_1.2fr_90px_150px_80px]">
      <span className="num text-[12px] text-muted">{hourOf(o.hour)}</span>
      <span>
        {plantName(o)} <span className="num ml-1 text-[11px] text-muted">#{o.serial}</span>
      </span>
      <span className="text-[12px] text-muted">{trust(o.plant)}</span>
      <span className="num text-[12px] md:text-right">{o.kWh.toLocaleString("en-US", { maximumFractionDigits: 3 })} kWh</span>
      <span className="num text-[12px] md:text-right">
        {usd(o.askUSD)} USD{o.rule === "scarce" ? <span className="ml-1 rounded-full bg-coral-wash px-1.5 text-[10px] text-coral-text">scarce</span> : null}
      </span>
      <span className="num text-[12px] text-muted md:text-right">{left(o.expiry, now.getTime())}</span>
    </li>
  );

  return (
    <>
      <PageTitle
        title="Market"
        sub={
          <>
            Every offer, bid and sale between the agents, read live from the market topic on Hedera {net}. Buyers bid; each certificate goes to the highest bid in a 30-second window.
          </>
        }
        right={<LedgerId id={ids.market} kind="topic" live />}
      />

      {!m ? (
        <Panel>
          <p className="text-[14px] text-coral-text">The market topic could not be read from the mirror node just now.</p>
        </Panel>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile icon={<Store size={15} strokeWidth={1.6} />} k="Open offers" v={String(m.open.length)} sub={`${openKwh.toLocaleString("en-US", { maximumFractionDigits: 1 })} kWh of certified hours on sale`} />
            <Tile icon={<ArrowRightLeft size={15} strokeWidth={1.6} />} k="Trades, 24 h" v={String(day.length)} sub={`${usd(day.reduce((t, x) => t + x.paidUSD, 0))} USD paid`} tone="good" />
            <Tile icon={<Gavel size={15} strokeWidth={1.6} />} k="Contested sales" v={String(m.contests)} sub="certificates two or more buyers bid for" tone={m.contests ? "warn" : undefined} />
            <Tile icon={<ShoppingBasket size={15} strokeWidth={1.6} />} k="Bids placed" v={String(m.bids)} sub="in the last 36 hours" />
          </div>

          <Panel className="mt-4" title="Open offers" action={<span className="num text-[12px] text-muted">{m.open.length}</span>}>
            {shown.length ? (
              <>
                <div className="hidden grid-cols-[96px_1.3fr_1.2fr_90px_110px_80px] gap-x-4 px-1 pb-2 text-[11px] text-muted md:grid">
                  <span>Hour (Lagos)</span>
                  <span>Plant</span>
                  <span>Meter data</span>
                  <span className="text-right">Energy</span>
                  <span className="text-right">Asking</span>
                  <span className="text-right">Expires in</span>
                </div>
                <ul>
                  {shown.map((o) => (
                    <OfferRow key={o.offerId} o={o} />
                  ))}
                </ul>
                {rest.length ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[13px] text-ink-2">Show {rest.length} more</summary>
                    <ul>
                      {rest.map((o) => (
                        <OfferRow key={o.offerId} o={o} />
                      ))}
                    </ul>
                  </details>
                ) : null}
              </>
            ) : (
              <p className="text-[14px] text-muted">Nothing on offer right now. Plants offer each certified hour a few minutes after it ends.</p>
            )}
          </Panel>

          <Panel className="mt-4" title="Recent trades" action={<span className="num text-[12px] text-muted">{m.trades.length}</span>}>
            {m.trades.length ? (
              <ul>
                {m.trades.slice(0, 20).map((t) => {
                  const over = t.askUSD > 0 ? Math.round(((t.paidUSD - t.askUSD) / t.askUSD) * 100) : 0;
                  return (
                    <li key={`${t.at}-${t.buyer}`} className="grid gap-1 border-t line py-2.5 text-[13px] first:border-t-0 md:grid-cols-[110px_1fr_auto] md:items-baseline md:gap-4">
                      <span className="num text-[12px] text-muted">{at(t.at)}</span>
                      <span className="min-w-0">
                        {buyerLink(t.buyer)} bought{" "}
                        {t.offers.slice(0, 2).map((o, i) => (
                          <span key={o.offerId}>
                            {i ? ", " : ""}
                            {plantName(o)} <span className="text-muted">{hourOf(o.hour)}</span>
                          </span>
                        ))}
                        {t.offers.length > 2 ? <span className="text-muted"> and {t.offers.length - 2} more</span> : null}
                        {t.losers.length ? (
                          <span className="mt-0.5 block text-[12px] text-coral-text">
                            contested: {t.losers.map((l, i) => (
                              <span key={l.bundle}>
                                {i ? ", " : ""}
                                {names.get(l.buyer) ?? l.buyer} {l.bidUSD !== null ? `bid ${usd(l.bidUSD)}` : ""}
                              </span>
                            ))}{" "}
                            lost
                          </span>
                        ) : null}
                      </span>
                      <span className="num text-[12px] md:text-right">
                        {usd(t.paidUSD)} USD{over > 0 ? <span className="ml-1 text-green">+{over}%</span> : null}
                        <span className="block text-[11px] text-muted">{t.kWh.toLocaleString("en-US", { maximumFractionDigits: 3 })} kWh</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[14px] text-muted">No trades in the last 36 hours.</p>
            )}
            <p className="mt-3 text-[12px] text-muted">
              Messages are accepted only from agents&apos; own accounts (who paid for each message on Hedera). <a className="underline" href={`${explorer}/topic/${ids.market}`} target="_blank" rel="noreferrer">The raw topic on HashScan</a>.
            </p>
          </Panel>
        </>
      )}
    </>
  );
}
