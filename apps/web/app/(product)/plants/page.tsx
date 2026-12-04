import type { Metadata } from "next";
import { getData } from "@/lib/data";
import { PLANTS } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { allHours, kwh, price, today } from "@/lib/view";
import { EnsName, LedgerId, PageTitle, PlantTag } from "@/components/ui";

export const metadata: Metadata = { title: "Plants" };

export default async function PlantsPage() {
  const data = await getData();
  const hours = allHours(data);
  const day = today(data);
  const live = data.ids !== null;

  return (
    <>
      <PageTitle title="Plants" sub="Sellers in NG-LAGOS" />
      <div className="grid gap-4 lg:grid-cols-3">
        {PLANTS.map((p) => {
          const readings = hours.flatMap((h) => h.readings.filter((r) => r.plant === p.name));
          const todayKwh = day.hours.reduce((s, h) => s + (h.readings.find((r) => r.plant === p.name)?.kWh ?? 0), 0);
          const certs = data.certificates.filter((c) => c.plant === p.name);
          const sold = certs.filter((c) => c.sale);
          const rejected = hours.flatMap((h) => h.rejections.filter((r) => r.plant === p.name));
          const earned = sold.reduce((s, c) => s + (c.sale?.priceUSD ?? 0), 0);
          const meter = data.ids?.meter[p.name];
          const rec = data.ids?.ens?.plants[p.name];
          const last = rec?.lastReading ? lagosOf(rec.lastReading.hour) : undefined;
          return (
            <article key={p.name} id={p.name} className="panel flex scroll-mt-6 flex-col p-5 md:p-6">
              <h2 className="text-[20px] leading-7 font-medium">{p.name}</h2>
              {rec ? (
                <p className="mt-0.5">
                  <EnsName name={rec.name} />
                </p>
              ) : null}
              <p className="mt-0.5 text-[14px] text-ink-2">
                {p.tech === "solar" ? "Solar" : "Wind"}, {p.capacityKw.toLocaleString("en-US")} kW, {p.place} · <PlantTag simulated={p.simulated} />
              </p>
              <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t line pt-4">
                <Fig k="Today" v={`${kwh(todayKwh)} kWh`} />
                {rec?.lastReading && last ? (
                  <Fig k="Last reading" v={`${kwh(rec.lastReading.kWh)} kWh, ${dayShort(last.date)} ${hh(last.hour)}:00`} />
                ) : (
                  <Fig k="Readings, this week" v={String(readings.length)} />
                )}
                <Fig k="Certificates" v={`${certs.length} minted, ${sold.length} sold`} />
                <Fig k="Earned" v={`${price(earned)} USD`} />
                <Fig k="Location" v={`${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`} />
                <div>
                  <dt className="text-[12px] text-muted">Meter topic</dt>
                  <dd className="mt-1">{meter ? <LedgerId id={meter} kind="topic" live={live} /> : <span className="num text-[13px] text-muted">none</span>}</dd>
                </div>
              </dl>
              {rejected.length ? (
                <p className="mt-auto border-t line pt-4 text-[13px]">
                  <span className="text-coral-text">{rejected.length} rejected this week</span>
                  <span className="num mt-1 block text-[12px] leading-5 text-ink-2">{rejected.at(-1)!.reason}</span>
                </p>
              ) : null}
            </article>
          );
        })}
      </div>
    </>
  );
}

function Fig({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-[12px] text-muted">{k}</dt>
      <dd className="num mt-1 text-[13px]">{v}</dd>
    </div>
  );
}
