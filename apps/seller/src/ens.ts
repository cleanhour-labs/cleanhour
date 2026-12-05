// Each plant's meter key updates its ENS last-reading after the reading is on HCS. Never blocks issuance:
// writes run in the background, one in flight per plant (its own key, so no nonce clashes); failures are logged.
import { loadEns, PLANT_SUBNAMES, why, writeLastReading } from "@cleanhour/ens";
import { loadBook } from "./book.ts";

const inFlight = new Map<string, Promise<unknown>>();

export function updateLastReadings(hour: string, log = console.log) {
  let st: ReturnType<typeof loadEns>;
  try {
    st = loadEns();
    if (!st.label) return;
  } catch {
    return;
  }
  const book = loadBook();
  for (const plant of PLANT_SUBNAMES) {
    const r = book.readings[`${plant}:${hour}`];
    if (!r) continue;
    const prev = inFlight.get(plant) ?? Promise.resolve();
    const next = prev
      .then(() => writeLastReading(st, plant, { hour, kWh: r.kWh, seq: r.seq }, () => undefined))
      .then(() => log(`    ens ${plant}.${st.prefix ? `${st.prefix}.` : ""}${st.label}.eth last-reading = ${hour} ${r.kWh} kWh (seq ${r.seq})`))
      .catch((e) => log(`    ens last-reading ${plant} failed (retried next hour): ${why(e)}`));
    inFlight.set(plant, next);
  }
}

/** Wait for pending ENS writes (end of a replay). */
export const flushEns = () => Promise.all(inFlight.values());
