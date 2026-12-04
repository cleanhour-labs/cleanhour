import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Award, Coins, Gauge, TriangleAlert } from "lucide-react";
import { getData } from "@/lib/data";
import { PLANTS } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { kwh, plantStats, price } from "@/lib/view";
import { PageTitle, PlantTag } from "@/components/ui";
import { PlantIcon, plantTone } from "@/components/plant-icon";

export const metadata: Metadata = { title: "Plants" };

export default async function PlantsPage() {
  const data = await getData();

  return (
    <>
      <PageTitle title="Plants" sub="Sellers in NG-LAGOS. Open one for its hours, certificates and refusals." />
      <div className="grid gap-4 lg:grid-cols-3">
        {PLANTS.map((p, i) => {
          const s = plantStats(data, p.name);
          const rec = data.ids?.ens?.plants[p.name];
          const last = rec?.lastReading ? lagosOf(rec.lastReading.hour) : undefined;
          return (
            <Link
              key={p.name}
              href={`/plants/${p.name}`}
              className={`plant-card panel enter group flex flex-col p-5 md:p-6 ${plantTone(p)} !bg-surface !text-ink`}
              style={{ animationDelay: `${i * 70}ms` }}
            >
              <div className="flex items-start gap-3">
                <PlantIcon p={p} />
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-1 text-[20px] leading-7 font-medium">
                    {p.name}
                    <ArrowUpRight size={16} strokeWidth={1.6} className="text-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
                  </h2>
                  <p className="text-[13px] text-ink-2">
                    {p.tech === "solar" ? "Solar" : "Wind"}, {p.capacityKw.toLocaleString("en-US")} kW, {p.place} · <PlantTag simulated={p.simulated} />
                  </p>
                </div>
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t line pt-4">
                <Fig icon={<Gauge size={14} strokeWidth={1.6} />} k="Today" v={`${kwh(s.todayKwh)} kWh`} />
                <Fig icon={<Award size={14} strokeWidth={1.6} />} k="Certificates" v={`${s.certs.length} minted, ${s.sold.length} sold`} />
                <Fig icon={<Coins size={14} strokeWidth={1.6} />} k="Earned" v={`${price(s.earned)} USD`} />
                <Fig
                  icon={<TriangleAlert size={14} strokeWidth={1.6} />}
                  k="Refused readings"
                  v={String(s.rejected.length)}
                  warn={s.rejected.length > 0}
                />
              </dl>
              <p className="num mt-auto border-t line pt-3 text-[12px] text-muted [margin-top:1.25rem]">
                {rec?.lastReading && last ? `Last reading ${kwh(rec.lastReading.kWh)} kWh, ${dayShort(last.date)} ${hh(last.hour)}:00` : `${s.readings} readings this week`}
              </p>
            </Link>
          );
        })}
      </div>
    </>
  );
}

function Fig({ icon, k, v, warn }: { icon: React.ReactNode; k: string; v: string; warn?: boolean }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-[12px] text-muted">
        {icon}
        {k}
      </dt>
      <dd className={`num mt-1 text-[13px] ${warn ? "text-coral-text" : ""}`}>{v}</dd>
    </div>
  );
}
