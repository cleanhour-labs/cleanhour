// The issuer's storage ledger: the ONLY source of truth for a battery's state of charge (SoC). The battery's own
// audit is never trusted. Charge = certificates pulled from the battery and burned ("charged into storage"),
// credited at kWh x efficiency. Discharge = new certificates for an hour, only within SoC, rate and order rules.
import fs from "node:fs";
import path from "node:path";
import { ROOT, cfg, type StorageSpec } from "./config.ts";
import { parseHour } from "./time.ts";

export interface ChargeRec {
  serials: number[];
  certHours: string[]; // hour of each charged certificate (same order as serials)
  certKwh: number[];
  kWh: number; // total charged
  stored: number; // kWh x efficiency
  status: "pending" | "pulled" | "credited";
  pullTx?: string;
  burnTx?: string;
  auditSeq?: number;
}
export interface DischargeRec {
  hour: string;
  kWh: number;
  sources: { charge: number; kWh: number; serials: number[]; certHours: string[] }[]; // FIFO draw from charges
  status: "posted" | "minted";
  auditSeq?: number;
  serials?: number[];
}
export interface StorageLedger {
  plant: string;
  charges: ChargeRec[];
  discharges: DischargeRec[];
}

const file = (plant: string) => path.join(ROOT, "state", `${cfg.network}-storage-${plant}.json`);
export const loadStorage = (plant: string): StorageLedger =>
  fs.existsSync(file(plant)) ? JSON.parse(fs.readFileSync(file(plant), "utf8")) : { plant, charges: [], discharges: [] };
export function saveStorage(l: StorageLedger) {
  fs.mkdirSync(path.dirname(file(l.plant)), { recursive: true });
  fs.writeFileSync(file(l.plant), `${JSON.stringify(l, null, 2)}\n`);
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const credited = (l: StorageLedger) => l.charges.filter((c) => c.status === "credited");
/** Energy a charge still holds (stored minus what discharges drew from it). */
const left = (l: StorageLedger, i: number) => r3(l.charges[i].stored - l.discharges.flatMap((d) => d.sources).filter((s) => s.charge === i).reduce((a, s) => a + s.kWh, 0));

/** Deliverable energy now (credited stored minus all discharges). */
export const socNow = (l: StorageLedger) => r3(credited(l).reduce((a, c) => a + c.stored, 0) - l.discharges.reduce((a, d) => a + d.kWh, 0));

export interface ChargeItem {
  serial: number;
  plant: string;
  hour: string;
  kWh: number;
}

/** null = may charge these; otherwise the reason (nothing moves). Pure. */
export function checkCharge(l: StorageLedger, items: ChargeItem[], spec: StorageSpec, isStoragePlant: (p: string) => boolean, now: Date): string | null {
  if (!items.length || items.length > 10) return "charge 1..10 certificates at a time";
  const already = new Set(l.charges.filter((c) => c.status !== "pending").flatMap((c) => c.serials));
  for (const it of items) {
    if (isStoragePlant(it.plant)) return `certificate ${it.serial} is a storage certificate: storage can't be recharged with its own output`;
    if (already.has(it.serial)) return `certificate ${it.serial} was already charged`;
    if (parseHour(it.hour).getTime() + 3_600_000 > now.getTime()) return `certificate ${it.serial}'s hour ${it.hour} is not complete`;
  }
  // Charge rate: per certificate hour, everything charged from that hour (before + now) <= maxKw.
  const perHour = new Map<string, number>();
  for (const c of credited(l)) c.certHours.forEach((h, k) => perHour.set(h, (perHour.get(h) ?? 0) + c.certKwh[k]));
  for (const it of items) perHour.set(it.hour, (perHour.get(it.hour) ?? 0) + it.kWh);
  for (const it of items) if ((perHour.get(it.hour) ?? 0) > spec.maxKw + 1e-9) return `charging ${r3(perHour.get(it.hour)!)} kWh from ${it.hour} exceeds ${spec.maxKw} kW`;
  const add = items.reduce((a, it) => a + it.kWh, 0) * spec.efficiency;
  if (socNow(l) + add > spec.capacityKwh * spec.efficiency + 1e-9) return `would hold ${r3(socNow(l) + add)} kWh, more than ${r3(spec.capacityKwh * spec.efficiency)} (capacity x efficiency)`;
  return null;
}

/** May the battery deliver `kWh` in `hour`? Returns the FIFO sources, or the reason. Pure. */
export function checkDischarge(l: StorageLedger, hour: string, kWh: number, spec: StorageSpec, now: Date): { sources: DischargeRec["sources"] } | string {
  if (!(kWh > 0)) return "discharge must be > 0 kWh";
  if (kWh > spec.maxKw + 1e-9) return `discharge ${kWh} kWh exceeds ${spec.maxKw} kW`;
  const t = parseHour(hour).getTime();
  if (t + 3_600_000 > now.getTime()) return `hour ${hour} is not complete`;
  if (l.discharges.some((d) => d.hour === hour)) return `already discharged in ${hour}`;
  if (l.discharges.some((d) => parseHour(d.hour).getTime() > t)) return `a later hour was already discharged`;
  // Only energy charged from hours BEFORE this one can be delivered in it.
  const usable = credited(l)
    .map((c) => l.charges.indexOf(c))
    .filter((i) => l.charges[i].certHours.every((h) => parseHour(h).getTime() < t));
  const avail = r3(usable.reduce((a, i) => a + left(l, i), 0));
  if (kWh > avail + 1e-9) return `only ${avail} kWh stored from earlier hours (state of charge), asked ${kWh}`;
  let need = kWh;
  const sources: DischargeRec["sources"] = [];
  for (const i of usable) {
    if (need <= 1e-9) break;
    const take = r3(Math.min(need, left(l, i)));
    if (take <= 0) continue;
    sources.push({ charge: i, kWh: take, serials: l.charges[i].serials, certHours: l.charges[i].certHours });
    need = r3(need - take);
  }
  return { sources };
}
