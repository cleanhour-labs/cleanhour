import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, ArrowLeft, Award, Coins, Gauge, MapPin, Radio, TriangleAlert } from "lucide-react";
import { getData } from "@/lib/data";
import { plantByName } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { kwh, plantStats, price, today } from "@/lib/view";
import { EnsName, LedgerId, Panel, PlantTag, TextLink } from "@/components/ui";
import { PlantIcon, plantTone } from "@/components/plant-icon";
import { AutoRefresh } from "@/components/auto-refresh";
import { LiveNow } from "@/components/live-now";
import { fetchLivePower } from "@/lib/live-power";

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  return { title: (await params).name };
}

export default async function PlantPage({ params }: { params: Promise<{ name: string }> }) {
  const p = plantByName((await params).name);
  if (!p) notFound();
  const data = await getData();
  const s = plantStats(data, p.name);
  const day = today(data);
  const live = data.ids !== null;
  const rec = data.ids?.ens?.plants[p.name];
  const meter = data.ids?.meter[p.name];
  const last = rec?.lastReading ? lagosOf(rec.lastReading.hour) : undefined;
  const peak = Math.max(1, ...s.todayByHour.map((x) => x.kWh));
  const recent = [...s.certs].reverse().slice(0, 10);
  // A bar opens that hour's certificate (reading, checks, mint, sale); hours without one open the hours grid.
  const certOf = new Map(s.certs.map((c) => [c.hour, c.serial]));
  const now = !p.simulated && data.ids && data.network ? await fetchLivePower(data.network, p.name) : null;

  return (
    <>
      <Link href="/plants" className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-ink-2 transition-colors hover:text-ink">
        <ArrowLeft size={14} strokeWidth={1.6} aria-hidden="true" /> All plants
      </Link>

      <header className="mb-6 flex flex-wrap items-center gap-4">
        <PlantIcon p={p} size={56} />
        <div className="min-w-0">
          <h1 className="text-[28px] leading-9 font-medium tracking-[-0.02em] md:text-[32px] md:leading-10">{p.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[14px] text-ink-2">
            {p.tech === "solar" ? "Solar" : "Wind"}, {p.capacityKw.toLocaleString("en-US")} kW, {p.place} · <PlantTag simulated={p.simulated} />
            {rec ? (
              <>
                · <EnsName name={rec.name} />
              </>
            ) : null}
          </p>
        </div>
        <div className="ml-auto self-end">
          <AutoRefresh at={new Date().toISOString()} />
        </div>
      </header>

      {now ? <LiveNow live={now} capacityKw={p.capacityKw} /> : null}

      <dl className="panel grid grid-cols-2 lg:grid-cols-5">
        <Fig i={0} icon={<Gauge size={15} strokeWidth={1.6} />} k="Today" v={kwh(s.todayKwh)} unit="kWh" />
        <Fig i={1} icon={<Activity size={15} strokeWidth={1.6} />} k="This week" v={kwh(s.weekKwh)} unit="kWh" />
        <Fig i={2} icon={<Award size={15} strokeWidth={1.6} />} k="Certificates" v={String(s.certs.length)} sub={`${s.sold.length} sold`} />
        <Fig i={3} icon={<Coins size={15} strokeWidth={1.6} />} k="Earned" v={price(s.earned)} unit="USD" />
        <Fig i={4} icon={<TriangleAlert size={15} strokeWidth={1.6} />} k="Refused readings" v={String(s.rejected.length)} warn={s.rejected.length > 0} />
      </dl>

      <Panel className="mt-4" title={`${dayShort(day.date)}, hour by hour`} action={<span className="num text-[12px] text-muted">peak {kwh(peak)} kWh</span>}>
        <div className={`${plantTone(p)} !bg-transparent`}>
          <div className="flex h-40 items-end gap-1" role="img" aria-label={`Readings today, peak ${kwh(peak)} kWh`}>
            {s.todayByHour.map(({ h, kWh, rejected }, i) => (
              <Link
                key={h.id}
                href={certOf.has(h.id) ? `/certificates/${certOf.get(h.id)}` : `/hours?h=${h.id}`}
                scroll={false}
                title={`${hh(h.lagos)}:00 · ${kwh(kWh)} kWh${rejected ? " · refused" : ""}`}
                className="group relative flex h-full flex-1 items-end"
              >
                <span
                  className={`bar-grow block w-full rounded-t-[4px] transition-opacity group-hover:opacity-80 ${rejected ? "bg-coral" : kWh ? "bg-[var(--plant)]" : "bg-sunk"}`}
                  style={{ height: `${Math.max(2, (kWh / peak) * 100)}%`, animationDelay: `${i * 18}ms` }}
                />
              </Link>
            ))}
          </div>
          {/* Every bar's hour under it (Lagos time); on narrow screens every third, so they stay readable. */}
          <div className="num mt-2 flex gap-1 text-[10px] text-muted md:text-[11px]">
            {s.todayByHour.map(({ h }, i) => (
              <span key={h.id} className={`flex-1 text-center ${i % 3 ? "hidden sm:block" : ""} ${certOf.has(h.id) ? "text-ink" : ""}`}>
                {String(hh(h.lagos)).padStart(2, "0")}
              </span>
            ))}
          </div>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-2">
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-[2px] bg-[var(--plant)]" aria-hidden="true" /> Reading
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-[2px] bg-coral" aria-hidden="true" /> Refused by the issuer
            </span>
          </p>
        </div>
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Latest certificates" action={<TextLink href={`/certificates?q=${p.name}`}>All</TextLink>}>
          {recent.length ? (
            <ul>
              {recent.map((c) => {
                const l = lagosOf(c.hour);
                return (
                  <li key={c.serial} className="border-t line first:border-t-0">
                    <Link href={`/certificates/${c.serial}`} className="-mx-2 grid h-10 grid-cols-[64px_1fr_auto_80px] items-center gap-3 rounded-[8px] px-2 text-[13px] transition-colors hover:bg-paper">
                      <span className="num text-[12px]">#{c.serial}</span>
                      <span className="num text-[12px] text-ink-2">
                        {dayShort(l.date)} {hh(l.hour)}:00
                      </span>
                      <span className="num text-[12px]">{kwh(c.kWh)} kWh</span>
                      <span className={`text-right text-[12px] ${c.burnTx ? "text-green" : c.sale ? "text-ink" : "text-muted"}`}>{c.burnTx ? "Retired" : c.sale ? "Sold" : "Held"}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">None this week</p>
          )}
        </Panel>

        <div className="grid content-start gap-4">
          <Panel title="Details">
            <dl className="text-[13px]">
              <Row icon={<MapPin size={14} strokeWidth={1.6} />} k="Location" v={<span className="num">{`${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`}</span>} />
              <Row icon={<MapPin size={14} strokeWidth={1.6} />} k="Zone" v={p.zone} />
              <Row icon={<Radio size={14} strokeWidth={1.6} />} k="Meter topic" v={meter ? <LedgerId id={meter} kind="topic" live={live} /> : "none"} />
              <Row
                icon={<Gauge size={14} strokeWidth={1.6} />}
                k="Last reading"
                v={<span className="num">{rec?.lastReading && last ? `${kwh(rec.lastReading.kWh)} kWh, ${dayShort(last.date)} ${hh(last.hour)}:00` : "n/a"}</span>}
              />
            </dl>
          </Panel>

          <Panel title="Refused readings" action={<span className="num text-[12px] text-muted">{s.rejected.length}</span>}>
            {s.rejected.length ? (
              <ul className="space-y-3">
                {[...s.rejected].reverse().slice(0, 6).map((r, i) => (
                  <li key={`${r.hour.id}-${i}`} className="text-[13px]">
                    <Link href={`/hours?h=${r.hour.id}`} scroll={false} className="flex justify-between gap-3 hover:underline">
                      <span className="num text-[12px]">
                        {dayShort(r.hour.date)} {hh(r.hour.lagos)}:00
                      </span>
                      <span className="num text-[12px] text-ink-2">{kwh(r.kWh)} kWh claimed</span>
                    </Link>
                    <span className="num mt-0.5 block text-[12px] leading-5 text-coral-text">{r.reason}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[14px] text-muted">None this week</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function Fig({ i, icon, k, v, unit, sub, warn }: { i: number; icon: React.ReactNode; k: string; v: string; unit?: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`line p-5 ${i % 2 ? "border-l" : ""} ${i > 1 ? "border-t lg:border-t-0" : ""} ${i > 0 ? "lg:border-l" : ""}`}>
      <dt className="flex items-center gap-1.5 text-[13px] text-ink-2">
        {icon}
        {k}
      </dt>
      <dd className={`fig mt-2 text-[26px] leading-8 font-medium ${warn ? "text-coral-text" : ""}`}>
        {v}
        {unit ? <span className="ml-1 text-[13px] font-normal text-muted">{unit}</span> : null}
      </dd>
      {sub ? <dd className="mt-0.5 text-[12px] text-muted">{sub}</dd> : null}
    </div>
  );
}

function Row({ icon, k, v }: { icon: React.ReactNode; k: string; v: React.ReactNode }) {
  return (
    <div className="flex h-10 items-center justify-between gap-3 border-t line first:border-t-0">
      <dt className="flex items-center gap-1.5 text-ink-2">
        {icon}
        {k}
      </dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}
