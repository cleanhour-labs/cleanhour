import type { Metadata } from "next";
import { Sun, Wind } from "lucide-react";
import { getData } from "@/lib/data";
import { PLANTS } from "@/lib/config";
import { allHours, kwh, today, usd } from "@/lib/view";
import { SourcePill } from "@/components/source-pill";
import { LedgerId, PageTitle, PlantTag } from "@/components/ui";

export const metadata: Metadata = { title: "Plants" };

export default async function PlantsPage() {
  const data = await getData();
  const hours = allHours(data);
  const day = today(data);
  const live = data.ids !== null;

  return (
    <>
      <PageTitle title="Plants" sub="Every seller the buyer can buy from. Only roof-lagos is a real meter." right={<SourcePill source={data.source} />} />
      <div className="grid gap-4 lg:grid-cols-3">
        {PLANTS.map((p) => {
          const Icon = p.tech === "wind" ? Wind : Sun;
          const readings = hours.flatMap((h) => h.readings.filter((r) => r.plant === p.name));
          const todayKwh = day.hours.reduce((s, h) => s + (h.readings.find((r) => r.plant === p.name)?.kWh ?? 0), 0);
          const certs = data.certificates.filter((c) => c.plant === p.name);
          const sold = certs.filter((c) => c.sale);
          const rejected = hours.flatMap((h) => h.rejections.filter((r) => r.plant === p.name));
          const earned = sold.reduce((s, c) => s + (c.sale?.priceUSD ?? 0), 0);
          const meter = data.ids?.meter[p.name];
          return (
            <article key={p.name} id={p.name} className={`flex flex-col rounded-[var(--radius-panel)] p-6 ${p.simulated ? "panel" : "bg-ink text-paper"}`}>
              <div className="flex items-start justify-between gap-3">
                <span className={`grid size-11 place-items-center rounded-full ${p.simulated ? "bg-paper text-ink-2" : "bg-paper/10 text-sun"}`}>
                  <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
                </span>
                <PlantTag simulated={p.simulated} />
              </div>
              <h2 className="mt-4 font-display text-[26px] font-semibold">{p.name}</h2>
              <p className={`text-[14px] ${p.simulated ? "text-ink-2" : "text-paper/70"}`}>
                {p.tech === "solar" ? "Solar" : "Wind"}, {p.capacityKw.toLocaleString("en-US")} kW, {p.place}
                {p.simulated ? ", simulated from real Open-Meteo weather" : ", read from its inverter every 5 minutes"}
              </p>
              <dl className={`mt-5 grid grid-cols-2 gap-4 border-t pt-4 ${p.simulated ? "line" : "border-paper/10"}`}>
                <Fig k="Today" v={`${kwh(todayKwh)} kWh`} dark={!p.simulated} />
                <Fig k="Readings this week" v={String(readings.length)} dark={!p.simulated} />
                <Fig k="Certificates" v={`${certs.length}, ${sold.length} sold`} dark={!p.simulated} />
                <Fig k="Earned" v={`${usd(earned, 4)} USD`} dark={!p.simulated} />
                <Fig k="Zone" v={p.zone} dark={!p.simulated} />
                <Fig k="Location" v={`${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`} dark={!p.simulated} />
              </dl>
              {rejected.length ? (
                <p className={`mt-4 rounded-2xl p-3 text-[13px] ${p.simulated ? "bg-coral-wash/60 text-coral-text" : "bg-coral/20"}`}>
                  {rejected.length} reading{rejected.length > 1 ? "s" : ""} rejected by the issuer this week: {rejected[0].reason}
                </p>
              ) : null}
              <p className={`mt-auto pt-5 text-[13px] ${p.simulated ? "text-ink-2" : "text-paper/70"}`}>
                Meter topic {meter ? <LedgerId id={meter} kind="topic" live={live} /> : <span className="num text-[12px]">shown once testnet is connected</span>}
              </p>
            </article>
          );
        })}
      </div>
      <p className="mt-6 max-w-3xl text-[14px] leading-6 text-ink-2">
        The roof&apos;s public location is rounded to 6.51, 3.25 in Lagos. Readings arrive on each plant&apos;s meter topic about ten minutes after the hour; the issuer checks
        them against its own weather data before it mints a certificate.
      </p>
    </>
  );
}

function Fig({ k, v, dark }: { k: string; v: string; dark: boolean }) {
  return (
    <div>
      <dt className={`text-[12px] ${dark ? "text-paper/60" : "text-muted"}`}>{k}</dt>
      <dd className="num mt-1 text-[14px]">{v}</dd>
    </div>
  );
}
