import { describe, expect, it } from "vitest";
import { AccountId, NftId, TokenId, TransferTransaction } from "@hiero-ledger/sdk";
import { checkMyScheduledLegs, checkScheduledLegs } from "../src/approval.ts";
import { OfferMismatch } from "../src/sale.ts";

const ids = { collection: "0.0.5000", usd: "0.0.6000" };
const SELLER = "0.0.1001", BATTERY = "0.0.1004", BUYER = "0.0.1002", VAULT = "0.0.1003";
function tx(legs: { nft?: [number, string, string][]; usd?: [string, bigint][] }) {
  let t = new TransferTransaction();
  for (const [s, from, to] of legs.nft ?? []) t = t.addNftTransfer(new NftId(TokenId.fromString(ids.collection), s), from, to);
  for (const [acct, amt] of legs.usd ?? []) t = t.addTokenTransfer(ids.usd, acct, amt);
  return t.setNodeAccountIds([new AccountId(3)]);
}
const mixed = () => tx({ nft: [[1, SELLER, BUYER], [9, BATTERY, BUYER]], usd: [[VAULT, -780_000n], [SELLER, 300_000n], [BATTERY, 480_000n]] });
const groups = [{ seller: SELLER, serials: [1], priceUnits: 300_000n }, { seller: BATTERY, serials: [9], priceUnits: 480_000n }];

describe("multi-seller large buy (wind + storage in one schedule)", () => {
  it("the full check (before the human signs) accepts exactly the agreed groups", () =>
    expect(() => checkScheduledLegs(mixed(), { groups, buyer: BUYER, priceUnits: 780_000n, ref: "b" }, VAULT, ids)).not.toThrow());
  it("the full check refuses a changed price or a missing group", () => {
    expect(() => checkScheduledLegs(mixed(), { groups: [groups[0]], buyer: BUYER, priceUnits: 300_000n, ref: "b" }, VAULT, ids)).toThrow(OfferMismatch);
    expect(() => checkScheduledLegs(mixed(), { groups: [groups[0], { ...groups[1], priceUnits: 1n }], buyer: BUYER, priceUnits: 300_001n, ref: "b" }, VAULT, ids)).toThrow(OfferMismatch);
  });
  it("each seller co-signs only if its own legs are exactly right", () => {
    expect(() => checkMyScheduledLegs(mixed(), groups[0], BUYER, ids)).not.toThrow();
    expect(() => checkMyScheduledLegs(mixed(), groups[1], BUYER, ids)).not.toThrow();
    expect(() => checkMyScheduledLegs(mixed(), { ...groups[1], priceUnits: 500_000n }, BUYER, ids)).toThrow(/my payment/);
  });
  it("a seller refuses a schedule that takes an extra certificate or money from it", () => {
    const extra = tx({ nft: [[1, SELLER, BUYER], [2, SELLER, BUYER]], usd: [[VAULT, -300_000n], [SELLER, 300_000n]] });
    expect(() => checkMyScheduledLegs(extra, groups[0], BUYER, ids)).toThrow(/exactly my 1/);
    const debit = tx({ nft: [[1, SELLER, BUYER]], usd: [[SELLER, -1n], [VAULT, 1n]] });
    expect(() => checkMyScheduledLegs(debit, groups[0], BUYER, ids)).toThrow(/my payment/);
  });
});
