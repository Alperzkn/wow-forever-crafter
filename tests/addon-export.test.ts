import { describe, expect, it } from "vitest";
import type { PriceEntry } from "../shared/types.ts";
import { renderDataLua, toUnixSeconds, type AddonExportInput } from "../server/lib/addon-export.ts";
import { newLua } from "./lua/run.ts";

const entry = (p10: number, market: number | null = null): PriceEntry => ({ min: p10 - 10, p10, median: p10 + 50, quantity: 843, listings: 37, market, trend: null });
const input: AddonExportInput = {
  writtenAt: 1764450120,
  refreshMinutes: 60,
  region: "eu",
  build: "1.60.1.71139",
  preferred: 111,
  houses: [{ id: 111, name: 'Alliance "Main" \\ House', faction: "Alliance", ruleset: "Normal", fetchedAt: 1764450000, prices: { "2589": entry(1250, 1320), "2996": entry(400) } }],
};

describe("renderDataLua", () => {
  it("renders loadable Lua with the schema fields", () => {
    const L = newLua();
    L.run(renderDataLua(input), "Data.lua");
    expect(L.get("ForeverCrafterData.version")).toBe(1);
    expect(L.get("ForeverCrafterData.preferred")).toBe(111);
    expect(L.get("ForeverCrafterData.refreshMinutes")).toBe(60);
    expect(L.get("ForeverCrafterData.writtenAt")).toBe(1764450120);
    expect(L.get("ForeverCrafterData.build")).toBe("1.60.1.71139");
    expect(L.get("ForeverCrafterData.houses.111.faction")).toBe("Alliance");
    expect(L.get("ForeverCrafterData.houses.111.ruleset")).toBe("Normal");
    expect(L.get("ForeverCrafterData.houses.111.fetchedAt")).toBe(1764450000);
    expect(L.get("ForeverCrafterData.houses.111.prices.2589")).toEqual([1240, 1250, 1300, 1320, 843, 37]);
  });
  it("writes a null market as 0 and a null ruleset as nil", () => {
    const L = newLua();
    L.run(renderDataLua({ ...input, houses: [{ ...input.houses[0], ruleset: null }] }));
    expect(L.get("ForeverCrafterData.houses.111.prices.2996")).toEqual([390, 400, 450, 0, 843, 37]);
    expect(L.get("ForeverCrafterData.houses.111.ruleset")).toBeUndefined();
  });
  it("escapes the house name", () => {
    const L = newLua();
    L.run(renderDataLua(input));
    expect(L.get("ForeverCrafterData.houses.111.name")).toBe('Alliance "Main" \\ House');
  });
  it("renders an empty snapshot as an empty prices table", () => {
    const L = newLua();
    L.run(renderDataLua({ ...input, houses: [{ ...input.houses[0], prices: {} }] }));
    expect(L.get("ForeverCrafterData.houses.111.prices")).toEqual({});
  });
  it("sorts item ids numerically for stable output", () => {
    const lua = renderDataLua({ ...input, houses: [{ ...input.houses[0], prices: { "10000": entry(1), "2996": entry(2), "2589": entry(3) } }] });
    expect(lua.indexOf("[2589]")).toBeLessThan(lua.indexOf("[2996]"));
    expect(lua.indexOf("[2996]")).toBeLessThan(lua.indexOf("[10000]"));
  });
});

describe("toUnixSeconds", () => {
  it("converts ISO timestamps to unix seconds", () => {
    expect(toUnixSeconds("2026-11-29T21:00:00.000Z")).toBe(1795986000);
  });
});
