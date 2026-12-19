import { describe, expect, it } from "vitest";
import { openDb } from "../server/lib/db.ts";
import { recordSnapshot } from "../server/lib/price-store.ts";
import { itemAnalysis, marketFor, parseAnalysisRequest, recipeTimingFor, snapshotContext } from "../server/lib/analysis.ts";
import type { ItemStats, PriceEntry, Recipe } from "../shared/types.ts";

const NOW = Date.UTC(2026, 11, 20, 12) / 1000; // 2026-12-20T12:00Z
const R = { hourlyDays: 30, dailyDays: 400 };
const st = (p10: number, qty = 100): ItemStats => ({ min: p10, p10, median: p10, quantity: qty, listings: 5 });
const pe = (p10: number): PriceEntry => ({ ...st(p10), market: null, trend: null });
const potion: Recipe = {
  spellId: 2330,
  name: "Minor Healing Potion",
  professionId: 171,
  skill: 1,
  trivialHigh: 55,
  productId: 118,
  productCount: 1,
  kind: "item",
  reagents: [
    { itemId: 2447, count: 1 },
    { itemId: 765, count: 1 },
    { itemId: 3371, count: 1 },
  ],
};
const req = { basis: "p10" as const, cut: 5, vendor: {} };

/** 30 days × 24 hourly snapshots: reagents 30/20/50, product 200 */
function seeded() {
  const db = openDb(":memory:");
  for (let i = 30 * 24; i >= 1; i--) {
    recordSnapshot(db, 1, NOW - i * 3600, { 2447: st(30), 765: st(20), 3371: st(50), 118: st(200) }, R);
  }
  return db;
}
const snapshot = { 2447: pe(30), 765: pe(20), 3371: pe(50), 118: pe(20000) };

describe("parseAnalysisRequest", () => {
  it("accepts a valid body and rejects bad ones", () => {
    expect(parseAnalysisRequest({ basis: "p10", cut: 5, vendor: { 2447: 10 }, knownRecipes: [2330] })).toEqual({
      basis: "p10",
      cut: 5,
      vendor: { 2447: 10 },
      knownRecipes: [2330],
    });
    expect(parseAnalysisRequest({ basis: "avg", cut: 5, vendor: {} })).toBeNull();
    expect(parseAnalysisRequest({ basis: "p10", cut: 101, vendor: {} })).toBeNull();
    expect(parseAnalysisRequest({ basis: "p10", cut: 5, vendor: { 2447: "a" } })).toBeNull();
    expect(parseAnalysisRequest({ basis: "p10", cut: 5, vendor: {}, knownRecipes: ["x"] })).toBeNull();
    expect(parseAnalysisRequest(null)).toBeNull();
  });
});

describe("itemAnalysis", () => {
  it("combines typical, verdict, profiles and turnover", () => {
    const a = itemAnalysis(seeded(), 1, 118, pe(20000), NOW);
    expect(a).toMatchObject({ itemId: 118, now: 20000, typical: 200, verdict: "expensive", rank: 100, turnover: 0 });
    expect(a.weekday.ready).toBe(true);
    expect(a.hour.ready).toBe(true);
    expect(a.days).toBe(30);
  });
  it("has no verdict for an item without a current price or history", () => {
    const a = itemAnalysis(seeded(), 1, 118, undefined, NOW);
    expect(a).toMatchObject({ now: null, verdict: null, rank: null, typical: 200 });
    expect(itemAnalysis(seeded(), 1, 999, pe(5), NOW)).toMatchObject({ typical: null, verdict: null, turnover: null, days: 0 });
    expect(itemAnalysis(seeded(), 1, 999, pe(5), NOW).weekday.ready).toBe(false);
  });
});

describe("recipeTimingFor", () => {
  it("prices now from the snapshot and typical from the daily rows", () => {
    const t = recipeTimingFor(seeded(), 1, potion, req, snapshot, NOW);
    expect(t).toMatchObject({ spellId: 2330, costNow: 100, costTypical: 100, productNow: 19000, productTypical: 190, profitNow: 18900, profitTypical: 90 });
    expect(t.series).toHaveLength(30);
    expect(t.series[0]).toMatchObject({ cost: 100, product: 190, profit: 90 });
    expect(t.buy.weekdayReady).toBe(true);
    expect(t.buy.hourReady).toBe(true);
  });
});

describe("marketFor", () => {
  it("lists the recipe to craft, the product to sell, and per-recipe summaries", () => {
    const m = marketFor(seeded(), 1, [potion], req, snapshot, NOW);
    expect(m.craftNow.map((r) => r.spellId)).toEqual([2330]);
    expect(m.craftNow[0]).toMatchObject({ profitNow: 18900, profitTypical: 90, diff: 18810, known: false });
    expect(m.sellNow.map((r) => r.itemId)).toEqual([118]);
    expect(m.buyNow).toEqual([]);
    expect(m.byRecipe["2330"]).toEqual({ profitNow: 18900, profitTypical: 90, matsCheap: false, productHigh: true });
    expect(m.timing).toHaveLength(1);
    expect(m.t).toBe((NOW - 3600) * 1000);
  });
  it("marks known recipes and lists cheap materials used by them", () => {
    const cheap = { ...snapshot, 2447: pe(3), 118: pe(200) };
    const m = marketFor(seeded(), 1, [potion], { ...req, knownRecipes: [2330] }, cheap, NOW);
    expect(m.buyNow).toEqual([{ itemId: 2447, now: 3, typical: 30, pct: -90, recipes: [2330], known: true }]);
    expect(m.craftNow).toEqual([]);
  });
  it("caches per snapshot and request", () => {
    const db = seeded();
    const a = marketFor(db, 1, [potion], req, snapshot, NOW);
    expect(marketFor(db, 1, [potion], { ...req, vendor: {} }, snapshot, NOW)).toBe(a);
    expect(marketFor(db, 1, [potion], { ...req, cut: 10 }, snapshot, NOW)).not.toBe(a);
    recordSnapshot(db, 1, NOW, { 118: st(200) }, R);
    expect(marketFor(db, 1, [potion], req, snapshot, NOW)).not.toBe(a);
  });
});

describe("hourly window and per-snapshot context", () => {
  const DAY = 86400;
  /** Hour 3 UTC is dear (1000) in days 8–30 ago and cheap (50) in the last 7 days; everything else 200. */
  function seededHour3() {
    const db = openDb(":memory:");
    for (let i = 30 * 24; i >= 1; i--) {
      const t = NOW - i * 3600;
      const hour = Math.floor(t / 3600) % 24;
      const recent = t >= NOW - 7 * DAY;
      const p = hour === 3 ? (recent ? 50 : 1000) : 200;
      recordSnapshot(db, 1, t, { 2447: st(p), 118: st(500) }, R);
    }
    return db;
  }
  const single: Recipe = { ...potion, reagents: [{ itemId: 2447, count: 1 }] };
  it("uses the last 7 days of hourly points for the hour windows", () => {
    const t = recipeTimingFor(seededHour3(), 1, single, req, { 2447: pe(200), 118: pe(500) }, NOW);
    expect(t.buy.hourReady).toBe(true);
    expect([1, 2, 3]).toContain(t.buy.hour); // a window containing hour 3
  });
  it("reuses the daily buckets and hourly means per snapshot across bodies", () => {
    const db = seeded();
    const a = snapshotContext(db, 1, NOW);
    expect(snapshotContext(db, 1, NOW)).toBe(a);
    expect(a.hourDays).toBeGreaterThanOrEqual(7);
    recordSnapshot(db, 1, NOW, { 118: st(200) }, R);
    expect(snapshotContext(db, 1, NOW)).not.toBe(a);
  });
});
