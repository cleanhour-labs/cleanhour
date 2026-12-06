import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedCall } from "../lib/agent-paths.ts";

test("only the listed signed-in calls are forwarded", () => {
  for (const [m, p] of [
    ["GET", "me"],
    ["POST", "join/buyer"],
    ["POST", "join/buyer/owner"],
    ["POST", "join/seller"],
    ["POST", "join/seller/check"],
    ["POST", "approve/prepare"],
    ["POST", "approve/submit"],
    ["GET", "plants/ade-roof/withdraw"],
    ["POST", "plants/ade-roof/withdraw"],
    ["GET", "agents/kemi-home/allowance"],
    ["POST", "agents/kemi-home/allowance"],
    ["POST", "agents/kemi-home/allowance/confirm"],
  ])
    assert.ok(allowedCall(m, p), `${m} ${p}`);
  for (const [m, p] of [
    ["POST", "me"],
    ["GET", "agents/kemi-home/allowance/confirm"],
    ["POST", "plants/../withdraw"],
    ["POST", "plants/Ade/withdraw"],
    ["POST", "plants/ade-roof/withdraw/extra"],
    ["POST", "agents/kemi-home"],
    ["DELETE", "plants/ade-roof/withdraw"],
    ["POST", "meter/ade-roof"],
  ])
    assert.ok(!allowedCall(m, p), `${m} ${p}`);
});

test("the money buttons' audit entries read in one line", async () => {
  const { summary } = await import("../lib/audit-view.ts");
  const e = (type: string, data: Record<string, unknown>) => ({ topic: "buyer" as const, seq: 1, at: "2026-12-06T10:00:00Z", agent: "x", type, data });
  assert.equal(summary(e("allowance.changed", { usd: "15.56", days: 7, tx: "t" })), "Spending limit set to 15.56 USDC (7 days)");
  assert.equal(summary(e("allowance.changed", { usd: "0.00", days: 0, tx: "t" })), "Spending stopped: its allowance is now 0");
  assert.equal(summary(e("treasury.withdraw", { amount: "0.48", to: "0.0.123", tx: "t" })), "0.48 USD returned to 0.0.123");
});
