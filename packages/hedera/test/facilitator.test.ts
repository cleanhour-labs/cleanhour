import { describe, expect, it } from "vitest";
import { offersNetwork } from "../src/x402.ts";

const launaLike = {
  kinds: [
    { x402Version: 2, scheme: "exact", network: "eip155:8453" },
    { x402Version: 1, scheme: "exact", network: "hedera:mainnet" },
    { x402Version: 2, scheme: "exact", network: "hedera:mainnet", extra: { feePayer: "0.0.10789914" } },
  ],
};

describe("facilitator choice: first whose /supported lists our network", () => {
  it("accepts exact v2 on our network and reads its fee payer", () =>
    expect(offersNetwork(launaLike, "hedera:mainnet")).toEqual({ ok: true, feePayer: "0.0.10789914" }));
  it("skips one that doesn't list our network", () => expect(offersNetwork(launaLike, "hedera:testnet").ok).toBe(false));
  it("skips a garbage body", () => {
    expect(offersNetwork(null, "hedera:mainnet").ok).toBe(false);
    expect(offersNetwork({ kinds: "x" }, "hedera:mainnet").ok).toBe(false);
  });
});
