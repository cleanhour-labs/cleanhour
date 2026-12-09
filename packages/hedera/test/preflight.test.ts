import { describe, expect, it } from "vitest";
import { hbarCost } from "../src/config.ts";
import { hbarNeeds, refillAmount } from "../src/preflight.ts";

describe("HBAR pre-flight estimate", () => {
  it("issuer needs certs x cost x margin; seller pays messages", () => {
    const n = hbarNeeds({ certs: 45, messages: 117, settles: 45 }, false);
    expect(n.issuer).toBeCloseTo(45 * hbarCost.certificate * hbarCost.margin, 2);
    expect(n.seller).toBeCloseTo(117 * hbarCost.topicMessage * hbarCost.margin, 2);
    expect(n.facilitator).toBeUndefined(); // a third-party facilitator pays its own fees
  });
  it("our own facilitator's fee payer is checked when it settles", () => {
    expect(hbarNeeds({ certs: 10, messages: 0, settles: 10 }, true).facilitator).toBeGreaterThan(0);
  });
  it("a full mainnet day (~45 certs) is more than the old 4 HBAR issuer target", () => {
    expect(hbarNeeds({ certs: 45, messages: 0, settles: 0 }, false).issuer!).toBeGreaterThan(20);
  });
});

describe("refillAmount (testnet auto top-up)", () => {
  it("sends nothing when the account has enough", () => expect(refillAmount(10, 5, 100)).toBe(0));
  it("sends the need plus a 20 HBAR cushion, at least 20", () => {
    expect(refillAmount(0.19, 0.46, 100)).toBe(21);
    expect(refillAmount(0, 30, 100)).toBe(50);
  });
  it("never sends more than 60 in one go", () => expect(refillAmount(0, 100, 500)).toBe(0)); // 60 can't cover 100: send nothing, keep the error
  it("keeps the operator's 5 HBAR floor", () => expect(refillAmount(0, 2, 15)).toBe(10));
  it("sends nothing when the operator can't cover the need", () => expect(refillAmount(0, 10, 12)).toBe(0));
});
