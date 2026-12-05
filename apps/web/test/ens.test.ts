import assert from "node:assert/strict";
import { test } from "node:test";
import { dnsEncode, idsFromEns, type TextReader } from "../lib/ens.ts";

// Invented records in the shape the agents publish on Sepolia. No network: a map stands in for the resolver.
const RECORDS: Record<string, Record<string, string>> = {
  "issuer.cleanhour.eth": {
    "hedera-account": "hedera:testnet:0.0.1001",
    "certificate-collection": "0.0.2002",
    "usd-token": "0.0.2001",
    "market-topic": "0.0.3201",
    "audit-topic": "0.0.3101",
    "seller-audit-topic": "0.0.3102",
  },
  "dc-lagos.cleanhour.eth": { "hedera-account": "hedera:testnet:0.0.1003", "audit-topic": "0.0.3103" },
  "roof-lagos.cleanhour.eth": {
    "hedera-account": "hedera:testnet:0.0.1002",
    "meter-topic": "0.0.3001",
    tech: "solar",
    "capacity-kw": "6",
    place: "Lagos",
    "grid-zone": "NG-LAGOS",
    "last-reading": JSON.stringify({ hour: "2026-12-04T08Z", kWh: "2.100", seq: 14 }),
  },
  "solar-sim.cleanhour.eth": { "hedera-account": "hedera:testnet:0.0.1002", "meter-topic": "0.0.3002", tech: "solar", "capacity-kw": "2000", "grid-zone": "NG-LAGOS", "last-reading": "not json" },
  "wind-sim.cleanhour.eth": { "hedera-account": "hedera:testnet:0.0.1002", "meter-topic": "0.0.3003", tech: "wind", "capacity-kw": "1500" },
  "battery.cleanhour.eth": { "hedera-account": "hedera:testnet:0.0.1006", tech: "storage", "capacity-kwh": "225" },
};
const reader =
  (records = RECORDS): TextReader =>
  async (name, key) =>
    records[name]?.[key] ?? "";

test("dnsEncode writes each label as length and bytes, ending in zero", () => {
  assert.equal(dnsEncode("cleanhour.eth"), "0x09636c65616e686f75720365746800");
  assert.throws(() => dnsEncode("a..eth"));
});

test("the market's ids resolve from the agents' ENS records", async () => {
  const { ids, error } = await idsFromEns("cleanhour.eth", reader());
  assert.equal(error, undefined);
  assert.ok(ids);
  assert.equal(ids.collection, "0.0.2002");
  assert.equal(ids.market, "0.0.3201");
  assert.deepEqual(ids.audit, { buyer: "0.0.3103", issuer: "0.0.3101", seller: "0.0.3102" });
  assert.deepEqual(ids.accounts, { buyer: "0.0.1003", seller: "0.0.1002", issuer: "0.0.1001", battery: "0.0.1006" });
  assert.equal(ids.ens?.battery, "battery.cleanhour.eth");
  assert.deepEqual(ids.meter, { "roof-lagos": "0.0.3001", "solar-sim": "0.0.3002", "wind-sim": "0.0.3003" });
  assert.equal(ids.ens?.buyer, "dc-lagos.cleanhour.eth");
  const roof = ids.ens?.plants["roof-lagos"];
  assert.equal(roof?.name, "roof-lagos.cleanhour.eth");
  assert.equal(roof?.capacityKw, 6);
  assert.deepEqual(roof?.lastReading, { hour: "2026-12-04T08Z", kWh: 2.1, seq: 14 });
  assert.equal(ids.ens?.plants["solar-sim"].lastReading, undefined);
});

test("a missing or malformed record is reported, never guessed", async () => {
  const broken = structuredClone(RECORDS);
  broken["issuer.cleanhour.eth"]["market-topic"] = "0.0.x";
  delete broken["dc-lagos.cleanhour.eth"]["audit-topic"];
  const r = await idsFromEns("cleanhour.eth", reader(broken));
  assert.equal(r.ids, null);
  assert.match(r.error ?? "", /market, buyerAudit/);
});

test("plants listing different seller accounts do not resolve to a seller", async () => {
  const split = structuredClone(RECORDS);
  split["wind-sim.cleanhour.eth"]["hedera-account"] = "hedera:testnet:0.0.9999";
  assert.match((await idsFromEns("cleanhour.eth", reader(split))).error ?? "", /seller/);
  assert.match((await idsFromEns("not a name", reader())).error ?? "", /bad ENS root/);
});

test("a market without a battery name still resolves, with no battery account", async () => {
  const none = structuredClone(RECORDS);
  delete none["battery.cleanhour.eth"];
  const { ids } = await idsFromEns("cleanhour.eth", reader(none));
  assert.equal(ids?.accounts.battery, undefined);
  assert.equal(ids?.ens?.battery, undefined);
});

test("mainnet reads only mainnet accounts: testnet records on the name say 'not published yet'", async () => {
  const early = await idsFromEns("cleanhour.eth", reader(), "mainnet");
  assert.equal(early.ids, null);
  assert.match(early.error ?? "", /still lists a Hedera testnet account.*not published/);
  const main = Object.fromEntries(
    Object.entries(RECORDS).map(([n, r]) => [n, { ...r, ...(r["hedera-account"] ? { "hedera-account": r["hedera-account"].replace("hedera:testnet:", "hedera:mainnet:") } : {}) }]),
  );
  const { ids, error } = await idsFromEns("cleanhour.eth", reader(main), "mainnet");
  assert.equal(error, undefined);
  assert.equal(ids?.accounts.issuer, "0.0.1001");
  // And the other way round: mainnet records never show on the testnet screens.
  assert.match((await idsFromEns("cleanhour.eth", reader(main), "testnet")).error ?? "", /still lists a Hedera mainnet account/);
});
