import { describe, expect, it } from "vitest";
import type { HouseInfo, PricesResponse } from "../shared/types.ts";
import { buildExportInput } from "../server/lib/addon.ts";

const houses: HouseInfo[] = [
  { id: 110, name: "Alliance Auction House", faction: "Alliance" },
  { id: 111, name: "Alliance Auction House", faction: "Alliance" },
];
const prices = (id: number): PricesResponse => ({ houseId: id, houseName: "Alliance Auction House", fetchedAt: "2026-11-29T21:00:00.000Z", items: {} });
const base = { tracked: [110, 111], houses, prices, refreshMinutes: 60, region: "eu", build: "b", now: 1795986120_000 };

describe("buildExportInput", () => {
  it("exports the preferred (Normal) house with faction and ruleset from shared/houses", () => {
    const input = buildExportInput(base);
    expect(input?.preferred).toBe(111);
    expect(input?.houses.map((h) => h.id)).toEqual([111]);
    expect(input?.houses[0]).toMatchObject({ name: "Alliance Auction House", faction: "Alliance", ruleset: "Normal", fetchedAt: 1795986000 });
    expect(input?.writtenAt).toBe(1795986120);
    expect(input?.refreshMinutes).toBe(60);
    expect(input?.build).toBe("b");
  });
  it("returns null when the preferred house has no snapshot yet", () => {
    expect(buildExportInput({ ...base, prices: (id) => ({ ...prices(id), fetchedAt: null }) })).toBeNull();
  });
  it("returns null when nothing is tracked", () => {
    expect(buildExportInput({ ...base, tracked: [] })).toBeNull();
  });
  it("maps an unknown faction to null and a house missing from the list to its API name", () => {
    const input = buildExportInput({ ...base, tracked: [119], houses: [{ id: 119, name: "Weird House", faction: "Unknown" }] });
    expect(input?.houses[0]).toMatchObject({ id: 119, name: "Weird House", faction: null, ruleset: null });
  });
});
