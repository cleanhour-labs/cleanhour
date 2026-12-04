import { describe, expect, it } from "vitest";
import { rateLimiter, refuse, type GuardPolicy } from "../src/guard.ts";

const p: GuardPolicy = { network: "hedera:testnet", asset: "0.0.1", payees: ["0.0.10"], maxUnits: 1_000_000n, minUnits: 100n };
const ok = { scheme: "exact", network: "hedera:testnet", asset: "0.0.1", payTo: "0.0.10", amount: "300" };

describe("facilitator serves only Cleanhour payments", () => {
  it("allows our own fee payment", () => expect(refuse(ok, p)).toBeNull());
  it("refuses a stranger's payee", () => expect(refuse({ ...ok, payTo: "0.0.99" }, p)).toMatch(/not a Cleanhour account/));
  it("refuses another asset (e.g. HBAR)", () => expect(refuse({ ...ok, asset: "0.0.0" }, p)).toMatch(/asset/));
  it("refuses another network", () => expect(refuse({ ...ok, network: "hedera:mainnet" }, p)).toMatch(/network/));
  it("refuses above the cap, allows at the cap", () => {
    expect(refuse({ ...ok, amount: "1000001" }, p)).toMatch(/above cap/);
    expect(refuse({ ...ok, amount: "1000000" }, p)).toBeNull();
  });
  it("refuses a malformed amount", () => expect(refuse({ ...ok, amount: "1e9" }, p)).toBe("bad amount"));
  it("refuses dust below the smallest fee (each settle costs our fee payer HBAR)", () => {
    expect(refuse({ ...ok, amount: "99" }, p)).toMatch(/below the smallest fee/);
    expect(refuse({ ...ok, amount: "100" }, p)).toBeNull();
  });
});

describe("rate limit", () => {
  it("limit+1 calls in a minute: the last is refused; a minute later it is allowed", () => {
    let t = 0;
    const allow = rateLimiter(3, () => t);
    expect([allow(), allow(), allow(), allow()]).toEqual([true, true, true, false]);
    t = 60_000;
    expect(allow()).toBe(true);
  });
});
