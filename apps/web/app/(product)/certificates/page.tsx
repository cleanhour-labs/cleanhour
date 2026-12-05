import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getData } from "@/lib/data";
import { PLANTS, plantByName } from "@/lib/config";
import { dayShort, hh, lagosOf } from "@/lib/time";
import { kwh, price } from "@/lib/view";
import type { Certificate } from "@/lib/types";
import { Filters, PageTitle, Pager, PlantTag, pageOf } from "@/components/ui";
import { CertSearch } from "@/components/cert-search";
import { PlantCell, type PlantSummary } from "@/components/plant-cell";
import { STORAGE } from "@/lib/config";
import { getNet } from "@/lib/data";
import { TRUST, fetchPlants } from "@/lib/plants";

export const metadata: Metadata = { title: "Certificates" };

const PER = 30;
const VIEWS = [
  { id: "bought", label: "Bought" },
  { id: "retired", label: "Retired" },
  { id: "held", label: "Held by the seller" },
  { id: "all", label: "All" },
] as const;
type View = (typeof VIEWS)[number]["id"];

const inView = (v: View) => (c: Certificate) => (v === "bought" ? !!c.sale : v === "retired" ? !!c.burnTx : v === "held" ? !c.sale : true);

function matches(c: Certificate, q: string) {
  if (!q) return true;
  const n = q.replace(/^#/, "");
  return /^\d+$/.test(n) ? String(c.serial).startsWith(n) : c.plant.includes(q.toLowerCase());
}

const status = (c: Certificate) => (c.burnTx ? { t: "Retired", cls: "text-green" } : c.sale?.viaSchedule ? { t: "Signed", cls: "text-ink" } : c.sale ? { t: "Bought", cls: "text-ink" } : { t: "Held", cls: "text-muted" });

export default async function CertificatesPage({ searchParams }: { searchParams: Promise<{ q?: string; view?: string; page?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 40);
  const view: View = VIEWS.some((x) => x.id === sp.view) ? (sp.view as View) : "bought";
  const data = await getData();
  // A short summary per plant for the hover card, and where its page is (fleet plants vs plants people added).
  const summaries = new Map<string, PlantSummary>();
  for (const p of PLANTS) summaries.set(p.name, { name: p.name, href: `/plants/${p.name}`, tech: p.tech, capacityKw: p.capacityKw, place: p.place, label: p.simulated ? "simulated from real weather" : "real meter (Deye inverter)" });
  summaries.set(STORAGE.name, { name: STORAGE.name, href: "/plants", tech: "battery", capacityKw: STORAGE.maxKw, place: STORAGE.place, label: "simulated storage", note: `${STORAGE.capacityKwh} kWh, sells only what it really holds` });
  for (const p of (await fetchPlants(await getNet()).catch(() => null)) ?? [])
    summaries.set(p.name, { name: p.name, href: `/seller/${p.name}`, tech: p.spec.tech, capacityKw: p.spec.capacityKw, place: p.spec.place, label: TRUST[p.meter.source].label, note: "added by its owner" });
  const all = [...data.certificates].reverse();
  const list = all.filter(inView(view)).filter((c) => matches(c, q));
  const pages = Math.max(1, Math.ceil(list.length / PER));
  const page = pageOf(sp.page, pages);
  const rows = list.slice((page - 1) * PER, page * PER);
  const qs = (o: { view?: View; page?: number }) => {
    const p = new URLSearchParams();
    const v = o.view ?? view;
    if (v !== "bought") p.set("view", v);
    if (q) p.set("q", q);
    if (o.page && o.page > 1) p.set("page", String(o.page));
    return `/certificates${p.size ? `?${p}` : ""}`;
  };
  const sold = all.filter((c) => c.sale).length;

  return (
    <>
      <PageTitle
        title="Certificates"
        sub={`${sold} bought, ${all.length - sold} held by the seller`}
        right={
          <Suspense>
            <CertSearch serials={all.map((c) => c.serial)} />
          </Suspense>
        }
      />
      <Filters label="Filter certificates" items={VIEWS.map((x) => ({ href: qs({ view: x.id }), label: x.label, count: all.filter(inView(x.id)).filter((c) => matches(c, q)).length, on: view === x.id }))} />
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
          {rows.map((c, i) => {
            const l = lagosOf(c.hour);
            const st = status(c);
            const exact = q.replace(/^#/, "") === String(c.serial);
            return (
              <li key={c.serial} className="ledger-row border-b line last:border-b-0" style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}>
                <Link
                  href={`/certificates/${c.serial}`}
                  className={`grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-paper md:grid-cols-[80px_1.4fr_1fr_1fr_1fr_100px] md:items-center md:px-6 ${exact ? "bg-green-wash" : ""}`}
                >
                  <span className="num text-[13px]">#{c.serial}</span>
                  <span className="text-[14px]">
                    {summaries.get(c.plant) ? <PlantCell p={summaries.get(c.plant)!}>{c.plant}</PlantCell> : c.plant} <PlantTag simulated={plantByName(c.plant)?.simulated ?? true} />
                  </span>
                  <span className="num text-[12px] text-ink-2">
                    {dayShort(l.date)} {hh(l.hour)}:00
                  </span>
                  <span className="num text-[12px] md:text-right">{kwh(c.kWh)} kWh</span>
                  <span className="num text-[12px] md:text-right">{c.sale ? price(c.sale.priceUSD) : c.offer ? price(c.offer.priceUSD) : "n/a"}</span>
                  <span className={`text-[12px] md:text-right ${st.cls}`}>{st.t}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        {!rows.length ? <p className="px-6 py-8 text-[14px] text-muted">{q ? `No certificate matches "${q}"` : "None yet"}</p> : null}
      </section>
      <Pager page={page} pages={pages} total={list.length} per={PER} href={(n) => qs({ page: n })} />
    </>
  );
}
