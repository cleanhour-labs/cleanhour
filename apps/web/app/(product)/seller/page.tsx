import type { Metadata } from "next";
import Link from "next/link";
import { Activity, Award, Coins, Fingerprint, Radio, ScrollText, Store, TriangleAlert, Wallet } from "lucide-react";
import { getData } from "@/lib/data";
import { PLANTS } from "@/lib/config";
import { dayLong, dayShort, hh, lagosOf } from "@/lib/time";
import { kwh, plantStats, price, today } from "@/lib/view";
import { EnsName, LedgerId, PageTitle, Panel, PlantTag, TextLink } from "@/components/ui";
import { PlantIcon } from "@/components/plant-icon";
import { Feed, IdRow, Tile } from "@/components/agent-parts";
import { MyPlants } from "@/components/my-plants";
import { fetchPlants, TRUST } from "@/lib/plants";
import { getNet } from "@/lib/data";
import { ArrowRight, Sun, Wind } from "lucide-react";

export const metadata: Metadata = { title: "Seller agent" };

export default async function SellerPage() {
  const net = await getNet();
  const signed = await fetchPlants(net);
  const data = await getData();
  const day = today(data);
  const live = data.ids !== null;
  const stats = PLANTS.map((p) => ({ p, s: plantStats(data, p.name) }));
  const roof = stats.find((x) => !x.p.simulated)!;
  const readingsToday = day.hours.reduce((s, h) => s + h.readings.length, 0);
  const minted = data.certificates.filter((c) => PLANTS.some((p) => p.name === c.plant));
  const sold = minted.filter((c) => c.sale).sort((a, b) => b.serial - a.serial);
  const earned = sold.reduce((s, c) => s + (c.sale?.priceUSD ?? 0), 0);
  const refused = stats.reduce((s, x) => s + x.s.rejected.length, 0);
  const rec = data.ids?.ens?.plants[roof.p.name];
  const last = rec?.lastReading;
  const peak = Math.max(0.001, ...roof.s.todayByHour.map((x) => x.kWh));
  const ours = new Set(["mint", "deliver", "reject", "offer", "sale", "sold", "issue.request", "decline", "cosigned"]);

  return (
    <>
      <PageTitle live={new Date().toISOString()} title="Sellers" sub={<>Each plant&apos;s seller agent reads its meter every hour, gets the issuer to certify it, and sells the certificates. {dayLong(day.date)}.</>} />

      <Panel title="Your plant" className="enter">
        <MyPlants signupOpen />
      </Panel>
      {signed && signed.length ? (
        <Panel title="Plants people added" className="mt-4">
          <ul className="grid gap-2">
            {signed.map((p) => (
              <li key={p.name}>
                <Link href={`/seller/${p.name}`} className="flex items-center justify-between rounded-[12px] border line px-4 py-3 transition-colors hover:bg-paper">
                  <span className="flex items-center gap-2.5 text-[15px]">
                    {p.spec.tech === "solar" ? <Sun size={16} strokeWidth={1.6} /> : <Wind size={16} strokeWidth={1.6} />} {p.name}
                    <span className="text-[12px] text-muted">
                      {p.spec.capacityKw} kW, {p.spec.place} · <span className={TRUST[p.meter.source].tone}>{TRUST[p.meter.source].label}</span>
                    </span>
                  </span>
                  <ArrowRight size={15} />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <h2 className="mt-10 mb-4 text-[20px] font-medium tracking-[-0.01em]">Our fleet&apos;s seller agent</h2>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile icon={<Radio size={15} strokeWidth={1.6} />} k="Meter readings today" v={String(readingsToday)} sub={`${PLANTS.length} plants, one reading each per hour`} />
        <Tile icon={<Award size={15} strokeWidth={1.6} />} k="Certificates issued" v={String(minted.length)} sub="this week, at most 100 kWh each" />
        <Tile icon={<Coins size={15} strokeWidth={1.6} />} k="Sold" v={price(earned)} unit="USD" tone="good" sub={`${sold.length} certificates`} />
        <Tile icon={<TriangleAlert size={15} strokeWidth={1.6} />} k="Readings refused" v={String(refused)} tone={refused ? "warn" : undefined} sub="by the issuer's physics check" />
      </div>

      <Panel className="enter mt-4" title="The real roof, today" action={<Link href={`/plants/${roof.p.name}`} className="text-[13px] underline decoration-ink/20 underline-offset-2">roof-lagos</Link>}>
        <div className="grid gap-5 md:grid-cols-[260px_1fr] md:items-end">
          <div>
            <p className="text-[13px] text-ink-2">Last reading, from the inverter, published on ENS</p>
            <p className="fig mt-1 text-[34px] leading-10 font-medium">
              {last ? kwh(last.kWh) : "-"}
              <span className="ml-1 text-[14px] font-normal text-muted">kWh</span>
            </p>
            <p className="num mt-1 text-[12px] text-muted">
              {last ? `${dayShort(lagosOf(last.hour).date)} ${hh(lagosOf(last.hour).hour)}:00 Lagos · meter seq ${last.seq}` : "no reading yet"}
            </p>
            {rec ? (
              <p className="mt-2">
                <EnsName name={rec.name} />
              </p>
            ) : null}
          </div>
          <div>
            <div className="flex h-28 items-end gap-1" role="img" aria-label={`The roof's readings today, peak ${kwh(peak)} kWh`}>
              {roof.s.todayByHour.map(({ h, kWh }, i) => (
                <span key={h.id} title={`${hh(h.lagos)}:00 · ${kwh(kWh)} kWh`} className={`bar-grow block flex-1 rounded-t-[3px] ${kWh ? "bg-green" : "bg-sunk"}`} style={{ height: `${Math.max(3, (kWh / peak) * 100)}%`, animationDelay: `${i * 18}ms` }} />
              ))}
            </div>
            <div className="num mt-1.5 flex justify-between text-[11px] text-muted">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>23</span>
            </div>
          </div>
        </div>
        <p className="mt-4 text-[12px] text-muted">The roof&apos;s battery fills by mid-morning, so it exports little: every kWh it sells is real and metered. Certificates are demo attestations, not accredited registry certificates.</p>
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Panel title="Its plants" action={<TextLink href="/plants">Plants</TextLink>}>
          <ul>
            {stats.map(({ p, s }) => (
              <li key={p.name} className="border-t line first:border-t-0">
                <Link href={`/plants/${p.name}`} className="-mx-2 grid grid-cols-[40px_1fr_auto] items-center gap-3 rounded-[8px] px-2 py-2.5 transition-colors hover:bg-paper">
                  <PlantIcon p={p} size={36} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-[14px] font-medium">
                      {p.name} <PlantTag simulated={p.simulated} />
                    </span>
                    <span className="block text-[12px] text-ink-2">
                      {p.tech === "solar" ? "Solar" : "Wind"}, {p.capacityKw.toLocaleString("en-US")} kW, {p.place}
                    </span>
                  </span>
                  <span className="num text-right text-[12px]">
                    {kwh(s.todayKwh)} kWh today
                    <span className="block text-muted">
                      {s.certs.length} certs · {s.sold.length} sold
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Identity">
          <dl>
            <IdRow icon={<Wallet size={14} strokeWidth={1.6} />} k="Seller account">
              {data.ids ? <LedgerId id={data.ids.accounts.seller} kind="account" live={live} /> : "-"}
            </IdRow>
            <IdRow icon={<Fingerprint size={14} strokeWidth={1.6} />} k="Plant names (ENS)">
              <span className="flex flex-col items-end gap-1">{data.ids?.ens ? PLANTS.map((p) => data.ids?.ens?.plants[p.name]).filter(Boolean).map((r) => <EnsName key={r!.name} name={r!.name} />) : "-"}</span>
            </IdRow>
            <IdRow icon={<Store size={14} strokeWidth={1.6} />} k="Market topic (offers)">
              {data.ids ? <LedgerId id={data.ids.market} kind="topic" live={live} /> : "-"}
            </IdRow>
            <IdRow icon={<ScrollText size={14} strokeWidth={1.6} />} k="Audit topic">
              {data.ids ? <LedgerId id={data.ids.audit.seller} kind="topic" live={live} /> : "-"}
            </IdRow>
            <IdRow icon={<Activity size={14} strokeWidth={1.6} />} k="Meter topic, roof">
              {data.ids?.meter[roof.p.name] ? <LedgerId id={data.ids.meter[roof.p.name]} kind="topic" live={live} /> : "-"}
            </IdRow>
          </dl>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Panel title="Latest sales" action={<TextLink href="/certificates">All</TextLink>}>
          {sold.length ? (
            <ul>
              {sold.slice(0, 10).map((c) => {
                const l = lagosOf(c.hour);
                return (
                  <li key={c.serial} className="border-t line first:border-t-0">
                    <Link href={`/certificates/${c.serial}`} className="-mx-2 grid h-10 grid-cols-[60px_1fr_auto_auto] items-center gap-3 rounded-[8px] px-2 text-[13px] transition-colors hover:bg-paper">
                      <span className="num text-[12px]">#{c.serial}</span>
                      <span className="truncate text-ink-2">
                        {c.plant} · {dayShort(l.date)} {hh(l.hour)}:00
                      </span>
                      <span className="num text-[12px]">{kwh(c.kWh)} kWh</span>
                      <span className="num text-[12px] text-green">+{price(c.sale!.priceUSD)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">No sales yet.</p>
          )}
        </Panel>
        <Panel title="What it did" action={<TextLink href="/audit?t=seller">Audit</TextLink>}>
          <Feed entries={data.audit.filter((e) => (e.topic === "seller" || e.topic === "issuer") && ours.has(e.type))} />
        </Panel>
      </div>
    </>
  );
}
