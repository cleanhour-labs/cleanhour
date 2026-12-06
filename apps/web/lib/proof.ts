// One Lagos day as 24 proof boxes: which hours certificates covered, and why the rest were not.
import type { DataSet, Day, Hour } from "./types.ts";
import { isStorage, plantByName } from "./config.ts";

export interface ProofBox {
  hour: Hour;
  clean: boolean;
  /** Covered by the real roof, not a simulated plant. */
  roof: boolean;
  plant?: string;
  kWh: number;
  /** Short reason for an hour that was not clean. */
  reason?: string;
  certs: { serial: number; burnTx?: string }[];
}

/** A day the buyer acted on: any hour with a decision. */
const decided = (d: Day) => d.hours.some((h) => h.decision.kind !== "none");

/** The day asked for, else the most recent day with decisions, with its neighbours for the picker. */
export function pickDay(data: DataSet, date?: string) {
  const days = data.days;
  let i = date ? days.findIndex((d) => d.date === date) : -1;
  if (i < 0) i = days.findLastIndex(decided);
  if (i < 0) i = days.length - 1;
  return { day: days[i] as Day | undefined, prev: days[i - 1]?.date, next: days[i + 1]?.date };
}

function reasonOf(h: Hour): string {
  const d = h.decision;
  if (h.state === "waiting") return "Awaiting signature";
  if (d.kind === "dirty") return d.overBudget ? "Over budget" : d.why;
  if (h.isNow) return "In progress";
  if (h.state === "future") return "Not yet";
  return "Not run";
}

export function proofBoxes(day: Day, data: DataSet): ProofBox[] {
  const bySerial = new Map(data.certificates.map((c) => [c.serial, c]));
  return day.hours.map((h) => {
    const d = h.decision;
    const clean = h.state === "real" || h.state === "bought";
    const serials = d.kind === "buy" ? (d.serials.length ? d.serials : [d.serial]).filter((x) => x > 0) : [];
    const plant = d.kind === "buy" || d.kind === "waiting" ? d.plant : undefined;
    return {
      hour: h,
      clean,
      roof: h.state === "real" || (plant !== undefined && !isStorage(plant) && plantByName(plant)?.simulated === false),
      plant,
      kWh: clean ? (h.load?.covered ?? (d.kind === "buy" ? d.kWh : 0)) : 0,
      reason: clean ? undefined : reasonOf(h),
      certs: serials.map((serial) => ({ serial, burnTx: bySerial.get(serial)?.burnTx })),
    };
  });
}

export function proofTotals(boxes: ProofBox[], day: Day) {
  return {
    clean: boxes.filter((b) => b.clean).length,
    kWh: boxes.reduce((s, b) => s + b.kWh, 0),
    spentUSD: day.book.purchasesUSD,
  };
}
