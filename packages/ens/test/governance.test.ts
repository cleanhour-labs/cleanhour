import { describe, expect, it } from "vitest";
import { classifyText, ENDPOINT_KEY, METER_TEXT, SENSITIVE_TEXT } from "../src/governance.ts";

describe("governed record classes", () => {
  it("payment and Hedera identity text records are sensitive", () => {
    for (const k of ["hedera-account", "uaid", "usd-token"]) expect(classifyText(k)).toBe("sensitive");
    expect(SENSITIVE_TEXT).toContain("hedera-account");
  });
  it("meter records stay with the meter keys", () => {
    for (const k of METER_TEXT) expect(classifyText(k)).toBe("meter");
  });
  it("descriptive records and the endpoint are routine", () => {
    for (const k of ["agent-context", "grid-zone", "tech", "capacity-kw", "market-topic", ENDPOINT_KEY]) expect(classifyText(k)).toBe("routine");
  });
});
