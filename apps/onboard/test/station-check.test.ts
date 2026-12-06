import { describe, expect, it } from "vitest";
import type { PlantRecord } from "@cleanhour/hedera";
import { checkStation, PlantError } from "../src/plants.ts";

const plant = (name: string, stationId: string, status = "active") => ({ name, status, meter: { source: "deye", stationId } }) as unknown as PlantRecord;
const ok = async () => ({ watts: 1, at: "x" });
const deps = (over: Partial<Parameters<typeof checkStation>[1]> = {}) => ({ latest: ok, plants: () => [plant("other", "222")], fleetStation: () => "999", ...over });
const input = (stationId: string) => ({ name: "my-roof", source: "deye" as const, stationId });

describe("Deye station check before funding", () => {
  it("passes a shared station nobody else sells", async () => {
    await expect(checkStation(input("111"), deps())).resolves.toBeUndefined();
  });
  it("refuses a station another plant already sells (no double counting)", async () => {
    await expect(checkStation(input("222"), deps())).rejects.toMatchObject({ status: 409 });
  });
  it("refuses our own roof's station without naming it", async () => {
    const e = await checkStation(input("999"), deps()).catch((x) => x);
    expect(e).toBeInstanceOf(PlantError);
    expect(e.status).toBe(409);
    expect(e.message).not.toMatch(/roof|999/);
  });
  it("a retired plant's station can be used again; resuming the same plant is fine", async () => {
    await expect(checkStation(input("333"), deps({ plants: () => [plant("old", "333", "retired"), plant("my-roof", "444")] }))).resolves.toBeUndefined();
    await expect(checkStation(input("444"), deps({ plants: () => [plant("my-roof", "444")] }))).resolves.toBeUndefined();
  });
  it("a station Deye won't show us is refused with how to share it", async () => {
    const latest = async () => {
      throw new Error("deye unreachable: deye /station/latest code 2101019 station not found");
    };
    await expect(checkStation(input("111"), deps({ latest }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/share it/) });
  });
  it("Deye being down is a retry, not a refusal", async () => {
    const latest = async () => {
      throw new Error("deye unreachable: fetch failed");
    };
    await expect(checkStation(input("111"), deps({ latest }))).rejects.toMatchObject({ status: 503 });
  });
  it("other meter types are not checked against Deye", async () => {
    let called = false;
    await checkStation({ name: "x", source: "sim" }, deps({ latest: async () => ((called = true), {}) }));
    expect(called).toBe(false);
  });
});
