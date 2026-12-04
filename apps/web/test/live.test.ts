import assert from "node:assert/strict";
import { test } from "node:test";
import { idsFromState, loadIds } from "../lib/ids.ts";
import { assemble, buildLive, type LiveInput, type RawMsg } from "../lib/live.ts";
import { tally } from "../lib/view.ts";

// A small, invented testnet day. Ids and transactions are fixtures, not real ledger entries.
const STATE = {
  accounts: { issuer: "0.0.1001", seller: "0.0.1002", buyer: "0.0.1003", treasury: "0.0.1004", vault: "0.0.1005" },
  usdToken: "0.0.2001",
  collection: "0.0.2002",
  topics: { meter: { "roof-lagos": "0.0.3001", "solar-sim": "0.0.3002", "wind-sim": "0.0.3003" }, audit: { issuer: "0.0.3101", seller: "0.0.3102", buyer: "0.0.3103" }, market: "0.0.3201" },
  associated: {},
};
const ids = idsFromState(STATE)!;
const SELLER = STATE.accounts.seller;
const BUYER = STATE.accounts.buyer;
const ISSUER = STATE.accounts.issuer;
const NOW = new Date("2026-12-04T10:30:00Z"); // 11:30 Lagos

let seq = 0;
const at = (iso: string) => `${Date.parse(iso) / 1000}.000000001`;
const msg = (payer: string, when: string, body: unknown): RawMsg => ({ seq: ++seq, consensus: at(when), payer, message: Buffer.from(JSON.stringify(body)).toString("base64") });
const ev = (payer: string, when: string, type: string, id: string, data: Record<string, unknown>) => msg(payer, when, { v: 1, id, agent: "x", type, at: when, data });
const tx = (n: number) => `0.0.1003@1764838800.00000000${n}`;

function input(extra: Partial<Record<"buyer" | "issuer", RawMsg[]>> = {}): LiveInput {
  seq = 0; // meter sequence numbers below: roof 1, solar 2, forged 3, wind 4
  const roofOffer = "roof-lagos:2026-12-04T08Z:5:r1";
  const windOffer = "wind-sim:2026-12-04T09Z:6:r1";
  return {
    ids,
    now: NOW,
    meter: {
      "roof-lagos": [msg(SELLER, "2026-12-04T09:01:00Z", { v: 1, plant: "roof-lagos", hour: "2026-12-04T08Z", kWh: "2.100", avgW: 2100, source: "deye", coveredSec: 3600 })],
      "solar-sim": [
        msg(SELLER, "2026-12-04T02:01:00Z", { v: 1, plant: "solar-sim", hour: "2026-12-04T01Z", kWh: "400.000", avgW: 400000, source: "sim", coveredSec: 3600 }),
        // Same topic, wrong payer: a forged reading must never show.
        msg(BUYER, "2026-12-04T02:02:00Z", { v: 1, plant: "solar-sim", hour: "2026-12-04T03Z", kWh: "999.000", avgW: 1, source: "sim", coveredSec: 3600 }),
      ],
      "wind-sim": [msg(SELLER, "2026-12-04T10:01:00Z", { v: 1, plant: "wind-sim", hour: "2026-12-04T09Z", kWh: "400.000", avgW: 400000, source: "sim", coveredSec: 3600 })],
    },
    market: [
      msg(SELLER, "2026-12-04T09:05:00Z", { v: 1, type: "offer", offerId: roofOffer, plant: "roof-lagos", zone: "NG-LAGOS", hour: "2026-12-04T08Z", serial: 5, kWh: "2.100", usdPerMWh: "3", priceUSD: "0.006300", expiry: "2026-12-05T09:05:00Z", rule: "normal" }),
      msg(SELLER, "2026-12-04T10:05:00Z", { v: 1, type: "offer", offerId: windOffer, plant: "wind-sim", zone: "NG-LAGOS", hour: "2026-12-04T09Z", serial: 6, kWh: "400.000", usdPerMWh: "3", priceUSD: "1.200000", expiry: "2026-12-05T10:05:00Z", rule: "normal" }),
      // An offer posted by the buyer's account is not an offer.
      msg(BUYER, "2026-12-04T10:06:00Z", { v: 1, type: "offer", offerId: "roof-lagos:2026-12-04T09Z:7:r1", plant: "roof-lagos", zone: "NG-LAGOS", hour: "2026-12-04T09Z", serial: 7, kWh: "0.001", usdPerMWh: "3", priceUSD: "0.000001", expiry: "2026-12-05T10:05:00Z", rule: "normal" }),
    ],
    audit: {
      issuer: [
        ev(ISSUER, "2026-12-04T02:10:00Z", "reject", "reject:solar-sim:2026-12-04T01Z:1", { plant: "solar-sim", hour: "2026-12-04T01Z", meterSeq: 2, reason: "solar output 400.000 kW above physical limit 0.050 kW (GHI 0 W/m2)" }),
        ev(ISSUER, "2026-12-04T09:03:00Z", "mint", "mint:roof-lagos:2026-12-04T08Z", { plant: "roof-lagos", hour: "2026-12-04T08Z", kWh: "2.100", seq: 1, serial: 5, tx: "0.0.1001@1764838900.000000001" }),
        ev(ISSUER, "2026-12-04T10:03:00Z", "mint", "mint:wind-sim:2026-12-04T09Z", { plant: "wind-sim", hour: "2026-12-04T09Z", kWh: "400.000", seq: 4, serial: 6, tx: "0.0.1001@1764842500.000000001" }),
        ...(extra.issuer ?? []),
      ],
      seller: [],
      buyer: [
        ev(BUYER, "2026-12-03T23:10:00Z", "rate", "rate:2026-12-04", { day: "2026-12-04", usdcNgn: 1360, source: "coingecko" }),
        ev(BUYER, "2026-12-03T23:11:00Z", "budget.resize", "resize:2026-12-04", { day: "2026-12-04", budgetNGN: 10000, usdcNgn: 1360, capUSD: "7.352941" }),
        ev(BUYER, "2026-12-04T08:10:00Z", "book", "book:2026-12-04:2026-12-04T07Z:none", { day: "2026-12-04", hour: "2026-12-04T07Z", action: "none", why: "no clean certificate offered for 2026-12-04T07Z: dirty hour" }),
        ev(BUYER, "2026-12-04T09:10:00Z", "buy", `buy:${tx(1)}`, { serial: 5, seller: SELLER, price: "0.006300", offerId: roofOffer, tx: tx(1) }),
        ev(BUYER, "2026-12-04T09:11:00Z", "book", "book:2026-12-04:2026-12-04T08Z:spot", { day: "2026-12-04", hour: "2026-12-04T08Z", action: "spot", offerId: roofOffer, priceUSD: "0.006300", plant: "roof-lagos", why: "cheapest of 1 offers for 2026-12-04T08Z", status: "bought" }),
        ev(BUYER, "2026-12-04T10:10:00Z", "schedule.waiting", "waiting:0.0.9001", { offerId: windOffer, scheduleId: "0.0.9001", priceUSD: "1.200000", why: "needs the human's signature" }),
        ev(BUYER, "2026-12-04T10:11:00Z", "book", "book:2026-12-04:2026-12-04T09Z:large", {
          day: "2026-12-04",
          hour: "2026-12-04T09Z",
          capUSD: "7.352941",
          purchasesUSD: "1.206300",
          supplyFeesUSD: "0.000300",
          baseCallsUSD: "0.005000",
          remainingUSD: "6.141341",
          action: "large",
          offerId: windOffer,
          priceUSD: "1.200000",
          plant: "wind-sim",
          why: "cheapest offer 1.200000 USD is above the per-purchase cap: needs the human's signature",
          status: "scheduled",
        }),
        // A copy of an event (same id) is counted once; one paid by the issuer is ignored.
        ev(BUYER, "2026-12-04T10:12:00Z", "book", "book:2026-12-04:2026-12-04T07Z:none", { day: "2026-12-04", hour: "2026-12-04T07Z", action: "spot", why: "replayed" }),
        ev(ISSUER, "2026-12-04T10:13:00Z", "book", "book:forged", { day: "2026-12-04", hour: "2026-12-04T06Z", action: "spot", why: "forged" }),
        ...(extra.buyer ?? []),
      ],
    },
  };
}

const lagos = (data: ReturnType<typeof buildLive>, h: number) => data.days.at(-1)!.hours[h];

test("ids come from the agents' state file shape, and a missing id means not configured", () => {
  assert.equal(ids.market, "0.0.3201");
  assert.equal(ids.meter["roof-lagos"], "0.0.3001");
  assert.equal(idsFromState({ ...STATE, collection: undefined }), null);
  assert.equal(idsFromState({ ...STATE, topics: { ...STATE.topics, market: "not-an-id" } }), null);
});

test("loadIds reads the state from the environment, and reports a bad one", async () => {
  assert.equal((await loadIds({ CLEANHOUR_TESTNET_STATE: JSON.stringify(STATE) })).ids?.collection, "0.0.2002");
  const bad = await loadIds({ CLEANHOUR_TESTNET_STATE: "{}" });
  assert.equal(bad.ids, null);
  assert.ok(bad.error);
  assert.deepEqual(await loadIds({}), { ids: null });
});

test("chunked messages are joined; an incomplete one is left out", () => {
  const text = Buffer.from('{"v":1,"hello":"world"}');
  const a = text.subarray(0, 10).toString("base64");
  const b = text.subarray(10).toString("base64");
  const chunk = (n: number, total: number, message: string, id = "t1"): RawMsg => ({ seq: n, consensus: "1764838800.000000001", payer: SELLER, message, chunk: { id, number: n, total } });
  const out = assemble([chunk(2, 2, b), chunk(1, 2, a), chunk(3, 2, a, "t2")]);
  assert.equal(out.length, 1);
  assert.equal(out[0].text, text.toString());
  assert.equal(out[0].payer, SELLER);
});

test("testnet data starts at the first day with activity and ends at now", () => {
  const data = buildLive(input());
  assert.equal(data.source, "testnet");
  assert.deepEqual(data.ids, ids);
  assert.equal(data.days.length, 1);
  assert.equal(data.days[0].date, "2026-12-04");
  assert.equal(data.days[0].hours.length, 24);
  assert.equal(data.nowHour, "2026-12-04T10Z");
  assert.ok(lagos(data, 11).isNow);
  assert.ok(data.days[0].hours.slice(11).every((h) => h.state === "future"));
});

test("a spot buy of the roof makes the hour real, with the ledger transaction", () => {
  const h = lagos(buildLive(input()), 9);
  assert.equal(h.state, "real");
  assert.equal(h.decision.kind === "buy" && h.decision.tx, tx(1));
  assert.equal(h.readings[0].source, "deye");
  assert.equal(h.offers[0].priceUSD, 0.0063);
});

test("a large buy waits for the human until the schedule is approved", () => {
  const waiting = lagos(buildLive(input()), 10);
  assert.equal(waiting.state, "waiting");
  assert.equal(waiting.decision.kind === "waiting" && waiting.decision.scheduleId, "0.0.9001");
  const signed = buildLive(input({ buyer: [ev(BUYER, "2026-12-04T10:20:00Z", "schedule.approved", "approved:0.0.9001", { scheduleId: "0.0.9001", tx: tx(2), by: "human" })] }));
  const h = lagos(signed, 10);
  assert.equal(h.state, "bought");
  assert.ok(h.decision.kind === "buy" && h.decision.approved);
  assert.equal(signed.certificates.find((c) => c.serial === 6)?.sale?.viaSchedule, "0.0.9001");
});

test("a refused hour is dirty with the buyer's own reason; hours it never ran are dirty and say so", () => {
  const data = buildLive(input());
  const refused = lagos(data, 8);
  assert.equal(refused.state, "dirty");
  assert.match(refused.decision.kind === "dirty" ? refused.decision.why : "", /no clean certificate offered/);
  const idle = lagos(data, 4);
  assert.equal(idle.state, "dirty");
  assert.match(idle.decision.kind === "dirty" ? idle.decision.why : "", /did not run/);
  const t = tally(data.days[0].hours);
  assert.equal(t.clean, 1);
});

test("night solar shows as rejected by the issuer, and forged messages never show", () => {
  const data = buildLive(input());
  const night = lagos(data, 2);
  assert.equal(night.rejections.length, 1);
  assert.equal(night.rejections[0].kWh, 400);
  assert.equal(night.offers.length, 0);
  assert.equal(lagos(data, 4).readings.length, 0); // the buyer-paid "reading" for 03Z
  assert.equal(lagos(data, 10).offers.length, 1); // the buyer-paid "offer" is gone
  assert.ok(!data.audit.some((e) => e.data.why === "forged" || e.data.why === "replayed"));
});

test("certificates trace reading, mint, offer and sale; the day's book comes from the buyer's last entry", () => {
  const data = buildLive(input());
  const c = data.certificates.find((x) => x.serial === 5)!;
  assert.equal(c.meterSeq, 1);
  assert.equal(c.offer?.priceUSD, 0.0063);
  assert.equal(c.sale?.tx, tx(1));
  assert.equal(c.readAt, "2026-12-04T09:01:00.000Z");
  const b = data.days[0].book;
  assert.equal(b.rateNGN, 1360);
  assert.equal(b.capUSD, 7.352941);
  assert.equal(b.remainingUSD, 6.141341);
});
