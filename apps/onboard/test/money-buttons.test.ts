import { describe, expect, it } from "vitest";
import { cfg, fromUnits, toUnits, type AgentRecord, type PlantRecord } from "@cleanhour/hedera";
import { WithdrawError, destinationWallets, feeReserve, ownAccount, ownedPlant, shortUsd, withdrawable } from "../src/withdraw.ts";
import { AllowanceError, allowanceParties, cents, parseDays } from "../src/allowance.ts";
import { allowanceUnits } from "../src/owner-join.ts";

const ME = "a".repeat(32);
const plant = (over: Partial<PlantRecord> = {}): PlantRecord => ({
  v: 1,
  name: "ade-roof",
  role: "seller",
  owner: ME,
  createdAt: "2026-12-05T10:00:00Z",
  status: "active",
  spec: { tech: "solar", capacityKw: 5, simulated: false, lat: 6.51, lon: 3.25, place: "Lagos", zone: "NG-LAGOS" } as PlantRecord["spec"],
  meter: { source: "push" },
  accounts: { seller: "0.0.500" },
  auditTopic: "0.0.501",
  txs: {},
  ...over,
});

describe("withdraw earnings: amount", () => {
  it("is the balance minus the fee reserve from the network config, never negative", () => {
    const reserve = toUnits(cfg.plantFunding.usd);
    expect(feeReserve()).toBe(reserve);
    expect(withdrawable(reserve + toUnits("0.48"))).toBe(toUnits("0.48"));
    expect(withdrawable(reserve)).toBe(0n);
    expect(withdrawable(reserve - 1n)).toBe(0n);
    expect(withdrawable(0n)).toBe(0n);
  });
  it("shows short amounts", () => {
    expect(shortUsd(toUnits("0.48"))).toBe("0.48");
    expect(shortUsd(toUnits("1"))).toBe("1.00");
    expect(shortUsd(toUnits("0.0003"))).toBe("0.0003");
  });
});

describe("withdraw earnings: who and where", () => {
  it("only the owner of an active signed-up plant", () => {
    expect(ownedPlant("ade-roof", plant(), ME).accounts.seller).toBe("0.0.500");
    expect(() => ownedPlant("ade-roof", plant(), "b".repeat(32))).toThrow(/owner/);
    expect(() => ownedPlant("ade-roof", null, ME)).toThrow(/no such plant/);
    expect(() => ownedPlant("ade-roof", plant({ status: "creating" }), ME)).toThrow(/no such plant/);
  });
  it("never a fleet plant, even with a record that claims this owner", () => {
    const fleet = Object.keys(cfg.plants)[0];
    expect(fleet).toBeTruthy();
    expect(() => ownedPlant(fleet, plant({ name: fleet }), ME)).toThrow(WithdrawError);
    expect(() => ownedPlant(fleet, plant({ name: fleet }), ME)).toThrow(/operated by Cleanhour/);
  });
  it("pays only the person's own linked wallets: account ids in the request are ignored, unknown wallets refused", async () => {
    const linked = ["0x" + "1".repeat(40)];
    expect(destinationWallets(linked, { to: "0.0.666", account: "0.0.666" })).toEqual(linked);
    expect(destinationWallets(linked, { wallet: linked[0].toUpperCase().replace("0X", "0x") })).toEqual(linked);
    expect(() => destinationWallets(linked, { wallet: "0x" + "2".repeat(40) })).toThrow(/not one you signed in with/);
    expect(() => destinationWallets(linked, { wallet: "0.0.666" })).toThrow(/not one you signed in with/);
    const accountFor = async (a: string) => (a === linked[0] ? { account: "0.0.777" } : null);
    expect(await ownAccount(destinationWallets(linked, { to: "0.0.666" }), accountFor)).toBe("0.0.777");
  });
  it("no Hedera wallet: a clear 400", async () => {
    await expect(ownAccount([], async () => null)).rejects.toThrow(/connect the HashPack wallet/);
    await expect(ownAccount(["0x" + "3".repeat(40)], async () => null)).rejects.toMatchObject({ status: 400 });
  });
});

const rules = { budgetNGN: 3000, approvalThresholdUSD: "1.00", load: { baseKwh: 0.3, jobs: [] } };
const agent = (over: Partial<AgentRecord> = {}): AgentRecord => ({
  v: 1,
  name: "kemi-home",
  role: "buyer",
  owner: ME,
  createdAt: "2026-12-05T10:00:00Z",
  status: "active",
  approverKey: "02".padEnd(66, "a"),
  approverAccount: "0.0.900",
  custody: "owner",
  rules,
  accounts: { buyer: "0.0.901", treasury: "0.0.900", vault: "0.0.900" },
  auditTopic: "0.0.902",
  txs: {},
  ...over,
});

describe("spending limit (owner-funded agent)", () => {
  it("days: whole numbers 0 to 30 only", () => {
    for (const d of [0, 3, 7, 14, 30]) expect(parseDays(d)).toBe(d);
    for (const bad of [-1, 31, 2.5, "7", null, undefined, NaN]) expect(() => parseDays(bad)).toThrow(AllowanceError);
  });
  it("0 days stops spending; otherwise the budget x days, rounded up to the cent", () => {
    expect(allowanceUnits(rules, 1 / 1350, 0)).toBe(0n);
    expect(cents(allowanceUnits(rules, 1 / 1350, 7))).toBe((Math.ceil((3000 / 1350) * 7 * 100) / 100).toFixed(2));
    expect(allowanceUnits(rules, 1 / 1350, 30)).toBeGreaterThan(allowanceUnits(rules, 1 / 1350, 14));
    expect(fromUnits(allowanceUnits(rules, 1 / 1350, 3))).toMatch(/^6\.67/);
  });
  it("owner and spender come from the record only, and only for its owner", () => {
    expect(allowanceParties(agent(), ME)).toMatchObject({ owner: "0.0.900", spender: "0.0.901" });
    expect(() => allowanceParties(agent(), "b".repeat(32))).toThrow(/owner/);
    expect(() => allowanceParties(agent({ custody: "server" }), ME)).toThrow(/no wallet allowance/);
    expect(() => allowanceParties(agent({ custody: undefined }), ME)).toThrow(AllowanceError);
    expect(() => allowanceParties(null, ME)).toThrow(/no such agent/);
    expect(() => allowanceParties(agent({ status: "creating" }), ME)).toThrow(/no such agent/);
  });
});
