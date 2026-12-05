import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMarket } from "../lib/market.ts";

const msg = (seq: number, payer: string, body: object, at = 1796476000 + seq) => ({ seq, consensus: `${at}.000000000`, payer, message: Buffer.from(JSON.stringify(body)).toString("base64") });
const offer = (id: string, serial: number) => ({ v: 1, type: "offer", offerId: id, plant: "roof-lagos", zone: "NG-LAGOS", hour: "2026-12-05T12Z", serial, kWh: "0.893", usdPerMWh: "3.000000", priceUSD: "0.002679", expiry: "2026-12-06T12:00:00.000Z", rule: "normal" });
const SELLER = "0.0.10";
const A = "0.0.20";
const B = "0.0.30";
const allowed = { sellers: new Set([SELLER]), buyers: new Set([A, B]) };
const now = new Date("2026-12-05T13:30:00Z");

test("market: one certificate, two bids, one trade; the loser is listed; a forged offer is ignored", () => {
  const raw = [
    msg(1, SELLER, offer("roof-lagos:2026-12-05T12Z:370:r1", 370)),
    msg(2, SELLER, offer("roof-lagos:2026-12-05T12Z:371:r1", 371)),
    msg(3, "0.0.666", offer("roof-lagos:2026-12-05T12Z:999:r1", 999)), // not a seller: dropped
    msg(4, A, { v: 1, type: "accept", bundle: "ba", offerIds: ["roof-lagos:2026-12-05T12Z:370:r1"], mode: "spot", buyer: A, payer: A, bidUSD: "0.002679" }),
    msg(5, B, { v: 1, type: "accept", bundle: "bb", offerIds: ["roof-lagos:2026-12-05T12Z:370:r1"], mode: "spot", buyer: B, payer: B, bidUSD: "0.002679" }),
    msg(6, SELLER, { v: 1, type: "sale", bundle: "ba", bytes: "AA==", validUntil: "2026-12-05T13:12:00Z" }),
    msg(7, SELLER, { v: 1, type: "decline", bundle: "bb", reason: "tied at 0.002679 USD with another buyer's bid; the earlier bid wins" }),
  ];
  const m = buildMarket(raw, allowed, now);
  assert.deepEqual(m.open.map((o) => o.serial), [371]);
  assert.equal(m.trades.length, 1);
  assert.equal(m.trades[0].buyer, A);
  assert.equal(m.trades[0].losers[0].buyer, B);
  assert.match(m.trades[0].losers[0].reason ?? "", /tied/);
  assert.equal(m.contests, 1);
});
