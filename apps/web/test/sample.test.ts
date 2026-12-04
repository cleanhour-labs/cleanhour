import assert from "node:assert/strict";
import { test } from "node:test";
import { RULES } from "../lib/config.ts";
import { buildSample, SAMPLE_NOW_LAGOS } from "../lib/sample.ts";
import { labelFor, lagosOf } from "../lib/time.ts";
import { tally } from "../lib/view.ts";

const data = buildSample();

test("hour labels: Lagos 00:00 is the previous UTC day 23Z, and maps back", () => {
  assert.equal(labelFor("2026-12-03", 0), "2026-12-02T23Z");
  assert.equal(labelFor("2026-12-03", 20), "2026-12-03T19Z");
  assert.deepEqual(lagosOf("2026-12-02T23Z"), { date: "2026-12-03", hour: 0 });
});

test("sample is a week of 24-hour days ending at now", () => {
  assert.equal(data.days.length, 7);
  for (const d of data.days) assert.equal(d.hours.length, 24);
  const today = data.days.at(-1)!;
  assert.equal(today.hours.filter((h) => h.isNow).length, 1);
  assert.ok(today.hours.slice(SAMPLE_NOW_LAGOS).every((h) => h.state === "future"));
  assert.ok(today.hours.slice(0, SAMPLE_NOW_LAGOS).every((h) => h.state !== "future"));
});

test("sample never links to HashScan and never claims to be live", () => {
  assert.equal(data.source, "sample");
  assert.equal(data.ids, null);
  assert.ok(data.certificates.every((c) => c.mintTx.startsWith("sample-")));
});

test("the buyer never spends past its daily cap", () => {
  for (const d of data.days) {
    const b = d.book;
    assert.ok(b.purchasesUSD + b.supplyFeesUSD + b.baseCallsUSD <= b.capUSD + 1e-9, `${d.date} over cap`);
    assert.ok(b.remainingUSD >= -1e-9);
  }
});

test("spot buys stay at or under the per-purchase cap; larger ones wait or were signed", () => {
  for (const h of data.days.flatMap((d) => d.hours)) {
    const x = h.decision;
    if (x.kind === "buy" && !x.approved) assert.ok(x.priceUSD <= RULES.approvalThresholdUSD);
    if (x.kind === "waiting" || (x.kind === "buy" && x.approved)) assert.ok(x.priceUSD > RULES.approvalThresholdUSD);
  }
});

test("night solar is rejected by physics and never certified", () => {
  const night = data.days.flatMap((d) => d.hours).filter((h) => h.lagos < 6);
  assert.ok(night.some((h) => h.rejections.some((r) => r.plant === "solar-sim")));
  for (const h of night) assert.ok(!h.offers.some((o) => o.plant.startsWith("solar") || o.plant === "roof-lagos"));
});

test("the real roof is the only plant whose certificates make an hour 'real'", () => {
  for (const h of data.days.flatMap((d) => d.hours)) {
    if (h.state === "real") assert.equal(h.decision.kind === "buy" && h.decision.plant, "roof-lagos");
    if (h.state === "bought") assert.notEqual(h.decision.kind === "buy" && h.decision.plant, "roof-lagos");
  }
  const t = tally(data.days.flatMap((d) => d.hours));
  assert.equal(t.clean, t.real + t.bought);
});
