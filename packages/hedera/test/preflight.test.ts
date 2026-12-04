import { describe, expect, it } from "vitest";
import { hbarCost } from "../src/config.ts";
import { hbarNeeds } from "../src/preflight.ts";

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
