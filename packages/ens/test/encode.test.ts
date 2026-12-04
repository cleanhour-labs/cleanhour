import { describe, expect, it } from "vitest";
import { hashDomain, hashTypedData, keccak256, recoverTypedDataAddress, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { base58, canonicalAid, CONSENT_TYPES, consentDomain, dnsEncode, encodeProof, erc7930, longZero, namehash, uaid } from "../src/encode.ts";
import { diffRecords } from "../src/setup.ts";

describe("DNS wire format", () => {
  it("encodes labels with length prefixes", () =>
    expect(dnsEncode("roof-lagos.cleanhour.eth")).toBe(toHex(new Uint8Array([10, ...Buffer.from("roof-lagos"), 9, ...Buffer.from("cleanhour"), 3, ...Buffer.from("eth"), 0]))));
});

describe("ENSIP-28 consent (pinned to the spec's constants)", () => {
  it("Consent type hash matches the spec", () =>
    expect(keccak256(toHex("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)"))).toBe("0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d"));
  it("Sepolia domain separator matches the spec", () =>
    expect(hashDomain({ domain: { ...consentDomain(11155111), chainId: 11155111n }, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }] } })).toBe(
      "0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6",
    ));
  it("a consent signed by the agent key recovers to it; a changed field doesn't", async () => {
    const a = privateKeyToAccount(generatePrivateKey());
    const message = { node: namehash("issuer.cleanhour.eth"), accountChainId: 296n, account: a.address, expiresAt: 1_800_000_000n };
    const signature = await a.signTypedData({ domain: consentDomain(11155111), types: CONSENT_TYPES, primaryType: "Consent", message });
    const rec = (m: typeof message) => recoverTypedDataAddress({ domain: consentDomain(11155111), types: CONSENT_TYPES, primaryType: "Consent", message: m, signature });
    expect(await rec(message)).toBe(a.address);
    expect(await rec({ ...message, accountChainId: 295n })).not.toBe(a.address);
    expect(await rec({ ...message, node: namehash("solar-sim.cleanhour.eth") })).not.toBe(a.address);
    expect(encodeProof(1n, signature).length).toBeGreaterThan(130);
    void hashTypedData;
  });
});

describe("ERC-7930 (ENSIP-31)", () => {
  it("reproduces the spec's USDC-on-Ethereum example", () =>
    expect(erc7930(1, "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBe("0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"));
  it("Hedera mainnet USDC: chain 295, long-zero address of 0.0.456858", () => {
    expect(longZero("0.0.456858")).toBe("0x000000000000000000000000000000000006f89a");
    // version 0001, EVM chain type 0000, chain ref length 02, ref 0x0127 (=295), address length 0x14
    expect(erc7930(295, longZero("0.0.456858"))).toBe(`0x0001000002012714${"000000000000000000000000000000000006f89a"}`);
  });
});

describe("HCS-14 UAID", () => {
  const f = { registry: "cleanhour", name: "issuer.cleanhour.eth", version: "1.0.0", protocol: "rest", nativeId: "hedera:testnet:0.0.5", skills: [17, 0] };
  it("base58 known vector", () => expect(base58(new Uint8Array(Buffer.from("hello world")))).toBe("StV1DL6CwTryKyV"));
  it("is deterministic across key order, case and whitespace", () => {
    expect(uaid(f)).toBe(uaid({ ...f, registry: " CleanHour ", protocol: "REST", skills: [0, 17] }));
    expect(canonicalAid(f)).toBe('{"name":"issuer.cleanhour.eth","nativeId":"hedera:testnet:0.0.5","protocol":"rest","registry":"cleanhour","skills":[0,17],"version":"1.0.0"}');
  });
  it("changes when a hashed field changes; routing params are in the spec's order", () => {
    expect(uaid({ ...f, skills: [17] })).not.toBe(uaid(f));
    expect(uaid(f)).toMatch(/^uaid:aid:[1-9A-HJ-NP-Za-km-z]+;uid=0;registry=cleanhour;proto=rest;nativeId=hedera:testnet:0\.0\.5$/);
  });
  it("rejects reserved skill ids 40-99", () => expect(() => uaid({ ...f, skills: [50] })).toThrow(/skill/));
});

describe("record diff (idempotent setup)", () => {
  const desired = { text: { a: "1", b: "2" }, data: { "payment-preference": "0x01" as Hex } };
  it("equal values → nothing to write", () => expect(diffRecords(desired, { text: { a: "1", b: "2" }, data: { "payment-preference": "0x01" } }, 0)).toEqual({ text: [], data: [] }));
  it("one changed value → one write", () => expect(diffRecords(desired, { text: { a: "1", b: "x" }, data: { "payment-preference": "0x01" } }, 0).text).toEqual([["b", "2"]]));
  it("a still-valid consent proof is kept, an expiring one is re-signed", () => {
    const k = "accounts[296][0xabc]";
    const d = { text: {}, data: { [k]: encodeProof(2_000_000_000n, "0x1234") } };
    expect(diffRecords(d, { text: {}, data: { [k]: encodeProof(1_900_000_000n, "0x99") } }, 1_800_000_000).data).toEqual([]);
    expect(diffRecords(d, { text: {}, data: { [k]: encodeProof(1_800_100_000n, "0x99") } }, 1_800_000_000).data).toHaveLength(1);
  });
});
