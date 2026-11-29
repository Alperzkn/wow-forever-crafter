import { describe, expect, it } from "vitest";
import { aggregateAuctions } from "../server/lib/aggregate.ts";
import { addSnapshot, itemHistory, marketValue, trend24h, type HouseHistory } from "../server/lib/history.ts";
import { parseProfessions, characterSlug } from "../server/lib/character.ts";
import { formatMoney, parseMoney } from "../shared/money.ts";

describe("aggregateAuctions", () => {
  it("computes unit prices for commodities and item auctions, skipping bid-only", () => {
    const stats = aggregateAuctions([
      { id: 1, item: { id: 2589 }, quantity: 20, unit_price: 50 },
      { id: 2, item: { id: 2589 }, quantity: 20, unit_price: 60 },
      { id: 3, item: { id: 2589 }, quantity: 160, unit_price: 80 },
      { id: 4, item: { id: 4305 }, quantity: 5, buyout: 5000 },
      { id: 5, item: { id: 4305 }, quantity: 1, bid: 100 },
    ]);
    expect(stats["2589"]).toEqual({ min: 50, p10: 50, median: 80, quantity: 200, listings: 3 });
    expect(stats["4305"]).toEqual({ min: 1000, p10: 1000, median: 1000, quantity: 5, listings: 1 });
  });

  it("uses quantity weighting for the 10th percentile", () => {
    // 1 cheap unit, 99 at 100: p10 should not be the single outlier
    const stats = aggregateAuctions([
      { id: 1, item: { id: 1 }, quantity: 1, unit_price: 1 },
      { id: 2, item: { id: 1 }, quantity: 99, unit_price: 100 },
    ]);
    expect(stats["1"].min).toBe(1);
    expect(stats["1"].p10).toBe(100);
  });
});

describe("history", () => {
  const hour = 3_600_000;
  const now = Date.parse("2026-11-22T20:00:00Z");
  const s = (p10: number) => ({ "2589": { min: p10 - 5, p10, median: p10 + 10, quantity: 100, listings: 5 } });

  it("keeps hourly points, rolls up days, computes trend and market value", () => {
    const h: HouseHistory = { houseId: 1, hourly: [], daily: [] };
    addSnapshot(h, now - 26 * hour, s(100), 30);
    addSnapshot(h, now - 24 * hour, s(100), 30);
    addSnapshot(h, now - 2 * hour, s(140), 30);
    addSnapshot(h, now, s(150), 30);
    expect(h.hourly).toHaveLength(4);
    expect(h.daily.map((d) => d.day)).toEqual(["2026-11-21", "2026-11-22"]);
    expect(trend24h(h, "2589", 150, now)).toBeCloseTo(50);
    const mv = marketValue(h, "2589", now)!;
    expect(mv).toBeGreaterThan(100);
    expect(mv).toBeLessThan(150);
    expect(itemHistory(h, "2589").hourly[3]).toEqual({ t: now, min: 145, p10: 150, quantity: 100 });
    expect(itemHistory(h, "404").hourly).toEqual([]);
  });

  it("prunes hourly points older than 72h and daily beyond the retention", () => {
    const h: HouseHistory = { houseId: 1, hourly: [], daily: [] };
    addSnapshot(h, now - 10 * 24 * hour, s(100), 7);
    addSnapshot(h, now, s(100), 7);
    expect(h.hourly).toHaveLength(1);
    expect(h.daily).toHaveLength(1);
  });
});

describe("character professions", () => {
  it("flattens tiers and secondaries", () => {
    const parsed = parseProfessions({
      primaries: [
        {
          profession: { id: 197, name: "Tailoring" },
          tiers: [{ skill_points: 150, max_skill_points: 225, known_recipes: [{ id: 2963, name: "Bolt of Linen Cloth" }] }],
        },
      ],
      secondaries: [{ profession: { id: 185, name: "Cooking" }, skill_points: 40, max_skill_points: 75, known_recipes: [{ id: 2538, name: "Charred Wolf Meat" }] }],
    });
    expect(parsed).toEqual([
      { id: 197, name: "Tailoring", skill: 150, maxSkill: 225, knownRecipes: [{ id: 2963, name: "Bolt of Linen Cloth" }] },
      { id: 185, name: "Cooking", skill: 40, maxSkill: 75, knownRecipes: [{ id: 2538, name: "Charred Wolf Meat" }] },
    ]);
  });
  it("builds a lowercase slug", () => {
    expect(characterSlug(" Alper ", "Ironforge")).toBe("alper-ironforge");
  });
});

describe("money", () => {
  it("formats", () => {
    expect(formatMoney(123456)).toBe("12g 34s 56c");
    expect(formatMoney(305)).toBe("3s 5c");
    expect(formatMoney(-50)).toBe("-50c");
    expect(formatMoney(null)).toBe("—");
  });
  it("parses", () => {
    expect(parseMoney("1g 20s")).toBe(12000);
    expect(parseMoney("1.5g")).toBe(15000);
    expect(parseMoney("250")).toBe(250);
    expect(parseMoney("abc")).toBeNull();
  });
});
