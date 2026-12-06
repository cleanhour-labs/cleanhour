import { test } from "node:test";
import assert from "node:assert/strict";
import { agoText, kwNow, parseLive } from "../lib/live-power.ts";

test("live power: strict parse, kW text and age", () => {
  assert.deepEqual(parseLive({ watts: 307, at: "2026-12-06T07:03:11Z", fetchedAt: "x" }), { watts: 307, at: "2026-12-06T07:03:11.000Z" });
  assert.equal(parseLive({ watts: -1, at: "2026-12-06T07:03:11Z" }), null);
  assert.equal(parseLive({ watts: "307", at: "2026-12-06T07:03:11Z" }), null);
  assert.equal(parseLive({ watts: 307, at: "soon" }), null);
  assert.equal(kwNow(307), "0.31 kW");
  assert.equal(kwNow(2450), "2.45 kW");
  const now = Date.parse("2026-12-06T07:10:00Z");
  assert.equal(agoText("2026-12-06T07:09:30Z", now), "just now");
  assert.equal(agoText("2026-12-06T07:03:00Z", now), "7 min ago");
});
