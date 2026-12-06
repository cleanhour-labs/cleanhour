import { describe, expect, it } from "vitest";
import type { AgentRecord } from "@cleanhour/hedera";
import { FEE_RESERVE_TINYBAR, RetireError, retirePlan } from "../src/retire.ts";

const rec = (o: Partial<AgentRecord> = {}) => ({ name: "kemi-home", role: "buyer", owner: "me", status: "active", custody: "owner", accounts: { treasury: "0.0.900", buyer: "0.0.901" }, ...o }) as unknown as AgentRecord;
const ledger = (allow = 0n, hbar = 300_000_000n) => ({ remainingAllowanceUnits: allow, agentTinybar: hbar });

describe("retiring a buyer agent", () => {
  it("only the owner can retire it", () => {
    expect(() => retirePlan(rec(), "someone-else", ledger())).toThrow(RetireError);
    expect(() => retirePlan(null, "me", ledger())).toThrow(/no such agent/);
  });
  it("an owner-funded agent must have its spending stopped first", () => {
    expect(() => retirePlan(rec(), "me", ledger(1n))).toThrow(/stop its spending first/);
  });
  it("leftover HBAR goes back to the owner's recorded account, minus a fee reserve", () => {
    const p = retirePlan(rec(), "me", ledger(0n, 300_000_000n));
    expect(p.to).toBe("0.0.900");
    expect(p.refundTinybar).toBe(300_000_000n - FEE_RESERVE_TINYBAR);
  });
  it("nothing is refunded when the balance is below the reserve; test-money agents are only retired; a repeat is a no-op", () => {
    expect(retirePlan(rec(), "me", ledger(0n, 5_000_000n)).refundTinybar).toBe(0n);
    expect(retirePlan(rec({ custody: undefined }), "me", ledger(5n, 9n))).toEqual({ refundTinybar: 0n, to: null, already: false });
    expect(retirePlan(rec({ status: "retired" }), "me", ledger(5n)).already).toBe(true);
  });
});
