import { describe, expect, it } from "vitest";
import { aggregateReagents, computeRecipeProfit } from "../shared/profit.ts";
import type { PriceEntry, Recipe } from "../shared/types.ts";

const e = (p10: number, extra: Partial<PriceEntry> = {}): PriceEntry => ({ min: p10, p10, median: p10, quantity: 100, listings: 10, market: null, trend: null, ...extra });

const potion: Recipe = {
  spellId: 2330,
  name: "Minor Healing Potion",
  professionId: 171,
  skill: 1,
  trivialHigh: 55,
  productId: 118,
  productCount: 1,
  reagents: [
    { itemId: 2447, count: 1 },
    { itemId: 765, count: 1 },
    { itemId: 3371, count: 1 },
  ],
  kind: "item",
};

describe("computeRecipeProfit", () => {
  const prices = { 2447: e(30), 765: e(20), 3371: e(50), 118: e(200) };

  it("uses the vendor price when it is cheaper than the AH", () => {
    const p = computeRecipeProfit(potion, prices, { basis: "p10", ahCutPct: 5, vendorPrices: { 3371: 20 } });
    expect(p.reagents.find((r) => r.itemId === 3371)).toMatchObject({ unit: 20, source: "vendor" });
    expect(p.cost).toBe(70);
    expect(p.revenue).toBe(190);
    expect(p.profit).toBe(120);
    expect(p.margin).toBeCloseTo(120 / 70);
  });

  it("reports missing reagent prices instead of guessing", () => {
    const p = computeRecipeProfit(potion, { 2447: e(30), 118: e(200) }, { basis: "p10", ahCutPct: 5, vendorPrices: {} });
    expect(p.cost).toBeNull();
    expect(p.profit).toBeNull();
    expect(p.missingReagents).toBe(2);
    expect(p.partialCost).toBe(30);
  });

  it("falls back from market to p10", () => {
    const p = computeRecipeProfit(potion, { ...prices, 118: e(200, { market: 300 }) }, { basis: "market", ahCutPct: 0, vendorPrices: {} });
    expect(p.sellUnit).toBe(300);
    expect(p.cost).toBe(100);
  });
});

describe("aggregateReagents", () => {
  it("sums reagents across crafts", () => {
    const lines = aggregateReagents([{ recipe: potion, times: 5 }], { 2447: e(30) }, { basis: "p10", ahCutPct: 5, vendorPrices: { 3371: 20 } });
    expect(lines.find((l) => l.itemId === 2447)).toMatchObject({ count: 5, total: 150, source: "ah" });
    expect(lines.find((l) => l.itemId === 3371)).toMatchObject({ count: 5, total: 100, source: "vendor" });
    expect(lines.find((l) => l.itemId === 765)).toMatchObject({ count: 5, total: null, source: "missing" });
  });
});
