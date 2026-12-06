import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSample } from "../lib/sample.ts";
import { pickDay, proofBoxes, proofTotals } from "../lib/proof.ts";
import { tally } from "../lib/view.ts";

const data = buildSample();

test("proof: defaults to the latest day with decisions, with neighbours for the picker", () => {
  const { day, prev, next } = pickDay(data);
  assert.equal(day?.date, data.days.at(-1)!.date);
  assert.equal(prev, data.days.at(-2)!.date);
  assert.equal(next, undefined);
  const first = pickDay(data, data.days[0].date);
  assert.equal(first.prev, undefined);
  assert.equal(first.next, data.days[1].date);
  assert.equal(pickDay(data, "1999-01-01").day?.date, day?.date);
});

test("proof: 24 boxes, clean ones match the tally and carry certificates, the rest a reason", () => {
  const day = data.days[0];
  const boxes = proofBoxes(day, data);
  assert.equal(boxes.length, 24);
  assert.deepEqual(boxes.map((b) => b.hour.lagos), [...Array(24).keys()]);
  assert.equal(proofTotals(boxes, day).clean, tally(day.hours).clean);
  for (const b of boxes) {
    if (b.clean) assert.ok(b.certs.length > 0 && b.kWh > 0 && !b.reason);
    else assert.ok(b.reason && b.certs.length === 0);
  }
  assert.equal(boxes.filter((b) => b.roof && b.clean).length, tally(day.hours).real);
});

test("proof: an empty data set gives no day, not a crash", () => {
  assert.equal(pickDay({ ...data, days: [] }).day, undefined);
});
