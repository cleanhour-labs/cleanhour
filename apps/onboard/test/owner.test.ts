import { describe, expect, it } from "vitest";
import { PrivateKey } from "@hiero-ledger/sdk";
import { cfg, fromUnits, keyFor, withAgent } from "@cleanhour/hedera";
import { allowanceUnits } from "../src/owner-join.ts";

describe("owner-funded buyer (real money stays in the owner's wallet)", () => {
  it("the allowance is the budget for N days, never more", () => {
    const u = allowanceUnits({ budgetNGN: 3000, approvalThresholdUSD: "1.00", load: { baseKwh: 0.3, jobs: [] } }, 1 / 1350);
    expect(Number(fromUnits(u))).toBeCloseTo(Math.ceil((3000 / 1350) * cfg.ownerAgent.allowanceDays * 100) / 100, 6);
  });
  it("inside an owner-funded agent there is no treasury key on this server, and no human key", async () => {
    const ctx = { name: "kemi-home", custody: "owner" as const, accounts: { buyer: "0.0.1", treasury: "0.0.2", vault: "0.0.2" }, keys: { buyer: PrivateKey.generateECDSA() }, auditTopic: "0.0.3", approverKey: "02".padEnd(66, "a"), rules: { budgetNGN: 3000, approvalThresholdUSD: "1.00", load: { baseKwh: 0.3, jobs: [] } } };
    await withAgent(ctx, async () => {
      expect(() => keyFor("treasury")).toThrow(/owner's own account/);
      expect(() => keyFor("human")).toThrow(/never on this server/);
      expect(keyFor("buyer").publicKey.toStringRaw()).toBe(ctx.keys.buyer.publicKey.toStringRaw());
    });
  });
});
