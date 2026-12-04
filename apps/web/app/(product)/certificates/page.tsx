import type { Metadata } from "next";
import Link from "next/link";
import { getData } from "@/lib/data";
import { plantByName } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { kwh, usd } from "@/lib/view";
import { SourcePill } from "@/components/source-pill";
import { Chip, PageTitle, PlantTag } from "@/components/ui";

export const metadata: Metadata = { title: "Certificates" };

export default async function CertificatesPage() {
  const data = await getData();
  const sold = [...data.certificates].filter((c) => c.sale).reverse();
  const held = data.certificates.length - sold.length;

  return (
    <>
      <PageTitle
        title="Certificates"
        sub={`${sold.length} bought by the data centre this week, ${held} still held by the seller. Each one is one plant, one hour, one meter reading.`}
        right={<SourcePill source={data.source} />}
      />
      <section className="panel overflow-hidden">
        <div className="hidden grid-cols-[90px_1.2fr_1fr_1fr_1fr_120px] gap-4 border-b line px-6 py-3 text-[12px] text-muted md:grid">
          <span>Serial</span>
          <span>Plant</span>
          <span>Hour (Lagos)</span>
          <span>Energy</span>
          <span>Price</span>
          <span>Status</span>
        </div>
        <ul>
          {sold.map((c) => {
            const l = lagosOf(c.hour);
            return (
              <li key={c.serial} className="border-b line last:border-b-0">
                <Link href={`/certificates/${c.serial}`} className="grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3.5 hover:bg-paper md:grid-cols-[90px_1.2fr_1fr_1fr_1fr_120px] md:items-center md:px-6">
                  <span className="num text-[14px] font-medium">#{c.serial}</span>
                  <span className="flex items-center gap-2 text-[14px]">
                    {c.plant} <PlantTag simulated={plantByName(c.plant)?.simulated ?? true} />
                  </span>
                  <span className="num text-[13px] text-ink-2">
                    {dayShort(l.date)} {hh(l.hour)}:00
                  </span>
                  <span className="num text-[13px]">{kwh(c.kWh)} kWh</span>
                  <span className="num text-[13px]">{usd(c.sale!.priceUSD, 4)} USD</span>
                  <span>{c.sale?.viaSchedule ? <Chip>Signed by a human</Chip> : <Chip tone="green">Bought</Chip>}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
