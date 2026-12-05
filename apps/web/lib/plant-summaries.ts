// One summary per plant for hover cards (fleet plants, the battery, plants people added), and where its page is.
import { PLANTS, STORAGE } from "./config.ts";
import { TRUST, fetchPlants } from "./plants.ts";
import type { Net } from "./network.ts";
import type { PlantSummary } from "@/components/plant-cell";

export async function plantSummaries(net: Net): Promise<Map<string, PlantSummary>> {
  const m = new Map<string, PlantSummary>();
  for (const p of PLANTS) m.set(p.name, { name: p.name, href: `/plants/${p.name}`, tech: p.tech, capacityKw: p.capacityKw, place: p.place, label: p.simulated ? "simulated from real weather" : "real meter (Deye inverter), vendor-verified" });
  m.set(STORAGE.name, { name: STORAGE.name, href: "/plants", tech: "battery", capacityKw: STORAGE.maxKw, place: STORAGE.place, label: "simulated storage", note: `${STORAGE.capacityKwh} kWh, sells only what it really holds` });
  for (const p of (await fetchPlants(net).catch(() => null)) ?? [])
    m.set(p.name, { name: p.name, href: `/seller/${p.name}`, tech: p.spec.tech, capacityKw: p.spec.capacityKw, place: p.spec.place, label: TRUST[p.meter.source].label, note: "added by its owner" });
  return m;
}
