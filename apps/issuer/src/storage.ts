// Issuer side of storage: charge (pull the battery's approved certificates, burn them, credit SoC, in one flow)
// and discharge (check SoC, post storage.discharge, mint storage certificates to the battery). The issuer's ledger
// is the only state of charge anyone trusts.
import { NftId, TokenBurnTransaction, TokenId, TransferTransaction } from "@hiero-ledger/sdk";
import {
  audit,
  cfg,
  checkCharge,
  checkDischarge,
  collection,
  formatKwh,
  isStorage,
  link,
  loadState,
  loadStorage,
  mintCertificate,
  mirror,
  parseHour,
  parseMetadata,
  party,
  saveStorage,
  socNow,
} from "@cleanhour/hedera";

export class StorageRefused extends Error {}

/** Validate a charge body before payment. */
export function parseChargeRequest(b: unknown): { plant: string; serials: number[] } | string {
  const body = b as { plant?: unknown; serials?: unknown };
  if (typeof body?.plant !== "string" || !cfg.storage[body.plant]) return "unknown storage plant";
  if (!Array.isArray(body.serials) || body.serials.length < 1 || body.serials.length > 10) return "serials must be 1..10";
  if (!body.serials.every((s) => Number.isSafeInteger(s) && s > 0) || new Set(body.serials).size !== body.serials.length) return "bad serials";
  return { plant: body.plant, serials: body.serials as number[] };
}
/** Validate a discharge body before payment. */
export function parseDischargeRequest(b: unknown): { plant: string; hour: string; kWh: string } | string {
  const body = b as { plant?: unknown; hour?: unknown; kWh?: unknown };
  if (typeof body?.plant !== "string" || !cfg.storage[body.plant]) return "unknown storage plant";
  if (typeof body.hour !== "string") return "hour required";
  try {
    parseHour(body.hour);
  } catch {
    return "bad hour";
  }
  if (typeof body.kWh !== "string" || !/^\d{1,7}\.\d{3}$/.test(body.kWh) || !(Number(body.kWh) > 0)) return "kWh must be a positive string with 3 decimals";
  return { plant: body.plant, hour: body.hour, kWh: body.kWh };
}

export async function charge(plant: string, serials: number[], now = new Date()) {
  const spec = cfg.storage[plant];
  const issuer = party("issuer");
  const battery = loadState().accounts.battery!;
  const l = loadStorage(plant);
  // Idempotent: the same serials again = the original result (or resume a pulled-but-not-burned charge).
  const prior = l.charges.findIndex((c) => c.serials.length === serials.length && c.serials.every((s) => serials.includes(s)));
  if (prior >= 0 && l.charges[prior].status === "credited") return { duplicate: true, ...l.charges[prior], soc: socNow(l) };

  const items = [];
  for (const serial of serials) {
    const n = await mirror.nft(collection(), serial);
    const md = n ? parseMetadata(n.metadata) : null;
    if (!n || !md) throw new StorageRefused(`certificate ${serial} not found`);
    const resumable = prior >= 0 && l.charges[prior].status === "pulled" && (n.owner === issuer.id.toString() || n.deleted);
    if (!resumable && (n.deleted || n.owner !== battery)) throw new StorageRefused(`certificate ${serial} is not held by the battery`);
    items.push({ serial, plant: md.plant, hour: md.hour, kWh: Number(md.kWh) });
  }
  let idx = prior;
  if (idx < 0) {
    const why = checkCharge(l, items, spec, isStorage, now);
    if (why) throw new StorageRefused(why);
    const kWh = Number(formatKwh(items.reduce((a, it) => a + it.kWh, 0)));
    l.charges.push({ serials, certHours: items.map((i) => i.hour), certKwh: items.map((i) => i.kWh), kWh, stored: Number(formatKwh(kWh * spec.efficiency)), status: "pending" });
    idx = l.charges.length - 1;
    saveStorage(l);
  }
  const rec = l.charges[idx];
  const col = collection();
  const latest = [...rec.certHours].sort().at(-1)!;
  if (rec.status === "pending") {
    // Pull with the battery's NFT allowance (issuer signs as the approved spender). Fails → nothing moved.
    let t = new TransferTransaction();
    for (const s of serials) t = t.addApprovedNftTransfer(new NftId(TokenId.fromString(col), s), battery, issuer.id);
    try {
      const resp = await t.setTransactionMemo(`charge:${plant}:${latest}`).execute(issuer.client);
      await resp.getReceipt(issuer.client);
      rec.pullTx = resp.transactionId.toString();
    } catch (e) {
      l.charges.splice(idx, 1);
      saveStorage(l);
      throw new StorageRefused(`could not take the certificates (allowance missing?): ${(e as Error).message}`);
    }
    rec.status = "pulled";
    saveStorage(l);
  }
  // Burn = "charged into storage": the midday certificates can never be used again.
  const still = (await Promise.all(serials.map(async (s) => ({ s, n: await mirror.waitFor(() => mirror.nft(col, s), (x) => x?.owner === issuer.id.toString() || x?.deleted === true, 10) })))).filter((x) => !x.n?.deleted).map((x) => x.s);
  if (still.length) {
    const resp = await new TokenBurnTransaction().setTokenId(col).setSerials(still).setTransactionMemo(`charge:${plant}:${latest}`).execute(issuer.client);
    await resp.getReceipt(issuer.client);
    rec.burnTx = resp.transactionId.toString();
  }
  rec.status = "credited";
  saveStorage(l);
  const soc = socNow(l);
  const a = await audit(loadState().topics.audit.issuer!, issuer, "issuer", "storage.charge", `charge:${plant}:${serials.join(",")}`, {
    plant,
    serials,
    certHours: rec.certHours,
    kWh: formatKwh(rec.kWh),
    stored: formatKwh(rec.stored),
    efficiency: spec.efficiency,
    socAfter: formatKwh(soc),
    pullTx: rec.pullTx,
    burnTx: rec.burnTx,
  });
  rec.auditSeq = a.seq;
  saveStorage(l);
  console.log(`storage charge ${plant}: ${serials.length} cert(s) ${formatKwh(rec.kWh)} kWh → stored ${formatKwh(rec.stored)}, SoC ${formatKwh(soc)} (${link.tx(rec.burnTx ?? rec.pullTx!)})`);
  return { duplicate: false, ...rec, soc };
}

export async function discharge(plant: string, hour: string, kWhStr: string, now = new Date()) {
  const spec = cfg.storage[plant];
  const issuer = party("issuer");
  const battery = party("battery");
  const l = loadStorage(plant);
  let d = l.discharges.find((x) => x.hour === hour);
  if (d?.status === "minted") return { duplicate: true, ...d, soc: socNow(l) };
  if (!d) {
    const r = checkDischarge(l, hour, Number(kWhStr), spec, now);
    if (typeof r === "string") throw new StorageRefused(r);
    const socBefore = socNow(l);
    d = { hour, kWh: Number(kWhStr), sources: r.sources, status: "posted" };
    l.discharges.push(d);
    saveStorage(l);
    // The provenance record the buyer checks: certificate meterSeq = this event's sequence number.
    const a = await audit(loadState().topics.audit.issuer!, issuer, "issuer", "storage.discharge", `discharge:${plant}:${hour}`, {
      plant,
      hour,
      kWh: kWhStr,
      maxKw: spec.maxKw,
      efficiency: spec.efficiency,
      socBefore: formatKwh(socBefore),
      socAfter: formatKwh(socBefore - Number(kWhStr)),
      sources: r.sources.map((s) => ({ kWh: formatKwh(s.kWh), burnedSerials: s.serials, chargedFrom: s.certHours })),
    });
    d.auditSeq = a.seq;
    saveStorage(l);
  }
  const m = await mintCertificate(plant, hour, kWhStr, d.auditSeq!, now, battery);
  d.serials = m.serials;
  d.status = "minted";
  saveStorage(l);
  console.log(`storage discharge ${plant} ${hour}: ${kWhStr} kWh → ${m.serials.length} cert(s), SoC ${formatKwh(socNow(l))}`);
  return { duplicate: false, ...d, soc: socNow(l) };
}

export const storageState = (plant: string) => {
  const l = loadStorage(plant);
  const spec = cfg.storage[plant];
  return { plant, soc: socNow(l), capacity: spec.capacityKwh * spec.efficiency, maxKw: spec.maxKw, efficiency: spec.efficiency, charges: l.charges.length, discharges: l.discharges.map((x) => ({ hour: x.hour, kWh: x.kWh, status: x.status })) };
};
