import type { Metadata } from "next";
import Link from "next/link";
import { getData } from "@/lib/data";
import { plantByName } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { kwh, price } from "@/lib/view";
import { PageTitle, PlantTag } from "@/components/ui";

export const metadata: Metadata = { title: "Certificates" };

export default async function CertificatesPage() {
  const data = await getData();
  const sold = [...data.certificates].filter((c) => c.sale).reverse();
  const held = data.certificates.length - sold.length;

  return (
    <>
      <PageTitle title="Certificates" sub={`${sold.length} bought, ${held} held by the seller`} />
      <section className="panel overflow-hidden">
        <div className="hidden grid-cols-[80px_1.4fr_1fr_1fr_1fr_100px] gap-4 border-b line px-6 py-3 text-[12px] text-muted md:grid">
          <span>Serial</span>
          <span>Plant</span>
          <span>Hour</span>
          <span className="text-right">Energy</span>
          <span className="text-right">Price, USD</span>
          <span className="text-right">Status</span>
        </div>
        <ul>
          {sold.map((c) => {
            const l = lagosOf(c.hour);
            return (
              <li key={c.serial} className="border-b line last:border-b-0">
                <Link href={`/certificates/${c.serial}`} className="grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-paper md:grid-cols-[80px_1.4fr_1fr_1fr_1fr_100px] md:items-center md:px-6">
                  <span className="num text-[13px]">#{c.serial}</span>
                  <span className="text-[14px]">
                    {c.plant} <PlantTag simulated={plantByName(c.plant)?.simulated ?? true} />
                  </span>
                  <span className="num text-[12px] text-ink-2">
                    {dayShort(l.date)} {hh(l.hour)}:00
                  </span>
                  <span className="num text-[12px] md:text-right">{kwh(c.kWh)} kWh</span>
                  <span className="num text-[12px] md:text-right">{price(c.sale!.priceUSD)}</span>
                  <span className="text-[12px] text-ink-2 md:text-right">{c.burnTx ? "Retired" : c.sale?.viaSchedule ? "Signed" : "Bought"}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
