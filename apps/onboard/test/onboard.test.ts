import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import { PrivateKey } from "@hiero-ledger/sdk";
import { hexToBytes } from "viem";
import { hederaSig, signerKey, signupHash } from "../src/keys.ts";
import { parseRules } from "../src/rules.ts";
import { Limiter } from "../src/limits.ts";
import { roleOf } from "@cleanhour/market";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

describe("wallet signatures", () => {
  it("recovers the signer's compressed key, the same one Hedera derives", async () => {
    const pk = generatePrivateKey();
    const h = signupHash("kemi-home", "did:privy:abc");
    const key = await signerKey(h, await sign({ hash: h, privateKey: pk, to: "hex" }));
    expect(key).toBe(PrivateKey.fromStringECDSA(pk.slice(2)).publicKey.toStringRaw());
  });
  it("a signature for another agent name or user recovers a different key (no replay)", async () => {
    const pk = generatePrivateKey();
    const sig = await sign({ hash: signupHash("a-one", "did:privy:abc"), privateKey: pk, to: "hex" });
    const mine = privateKeyToAccount(pk).publicKey;
    expect(await signerKey(signupHash("a-two", "did:privy:abc"), sig)).not.toBe(mine);
    expect(await signerKey(signupHash("a-one", "did:privy:xyz"), sig)).not.toContain(mine.slice(4, 20));
  });
  it("malformed signatures are refused", async () => {
    await expect(signerKey(signupHash("x-y-z", "u"), "0x1234")).rejects.toThrow();
  });
  it("a high-s signature becomes low-s for Hedera, and verifies", async () => {
    const pk = generatePrivateKey();
    const msg = new Uint8Array([1, 2, 3]);
    const { keccak256 } = await import("viem");
    const sig = hexToBytes(await sign({ hash: keccak256(msg), privateKey: pk, to: "hex" }));
    const s = BigInt(`0x${Buffer.from(sig.slice(32, 64)).toString("hex")}`);
    const high = new Uint8Array(sig);
    high.set(hexToBytes(`0x${(N - s).toString(16).padStart(64, "0")}`), 32);
    const fixed = hederaSig(`0x${Buffer.from(high).toString("hex")}`);
    expect(Number(`0x${Buffer.from(fixed.slice(32, 33)).toString("hex")}`)).toBeLessThan(0x80);
    expect(PrivateKey.fromStringECDSA(pk.slice(2)).publicKey.verify(msg, fixed)).toBe(true);
  });
});

describe("sign-up rules", () => {
  const ok = { budgetNGN: 3000, approvalThresholdUSD: "0.50", load: { baseKwh: 0.5, jobs: [{ id: "laundry", kWh: 2, hours: 1, earliest: 9, deadline: 16 }] } };
  it("accepts a sensible household", () => expect(parseRules(ok).load.jobs[0].id).toBe("laundry"));
  it("refuses out-of-range or oversized input", () => {
    expect(() => parseRules({ ...ok, budgetNGN: 10_000_000 })).toThrow();
    expect(() => parseRules({ ...ok, load: { baseKwh: 1, jobs: [1, 2, 3] } })).toThrow();
    expect(() => parseRules({ ...ok, load: { baseKwh: 1, jobs: [{ id: "x", kWh: 1, hours: 3, earliest: 10, deadline: 11 }] } })).toThrow(/fit/);
    expect(() => parseRules({ ...ok, load: { baseKwh: 1, jobs: [{ id: "Bad Name!", kWh: 1, hours: 1, earliest: 1, deadline: 2 }] } })).toThrow();
    expect(() => parseRules(null)).toThrow();
  });
});

describe("limits", () => {
  it("the 6th sign-up in an hour is refused", () => {
    const l = new Limiter(5, 3_600_000);
    const t = 1_000_000;
    for (let i = 0; i < 5; i++) expect(l.take("all", t + i)).toBe(true);
    expect(l.take("all", t + 10)).toBe(false);
    expect(l.take("all", t + 3_600_001)).toBe(true);
  });
});

describe("market senders", () => {
  it("any registered buyer account is a buyer; others are nobody", () => {
    const parties = { seller: "0.0.1", buyer: ["0.0.2", "0.0.9"] };
    expect(roleOf("0.0.9", parties)).toBe("buyer");
    expect(roleOf("0.0.7", parties)).toBeUndefined();
  });
});
