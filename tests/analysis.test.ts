import { describe, expect, it } from "vitest";
import {
  bestWeekday,
  bestWindow,
  hourProfile,
  opportunities,
  percentileRank,
  recipeHourProfiles,
  recipeSeries,
  recipeTiming,
  toOpts,
  turnover,
  typicalPrice,
  verdict,
  weekdayProfile,
} from "../shared/analysis.ts";
import type { PriceEntry, Recipe } from "../shared/types.ts";

const DAY = 86400;
const noon = (iso: string) => Date.parse(`${iso}T12:00:00Z`) / 1000;

describe("typicalPrice", () => {
  it("is the median of the last 30 values, needing at least 7", () => {
    expect(typicalPrice([1, 2, 3, 4, 5, 6])).toBeNull();
    expect(typicalPrice([10, 20, 30, 40, 50, 60, 70])).toBe(40);
    expect(typicalPrice([1000, ...Array<number>(30).fill(5)])).toBe(5);
  });
});

describe("verdict", () => {
  const ramp = Array.from({ length: 30 }, (_, i) => (i + 1) * 10); // 10..300, typical 155
  it("ranks now among the daily values", () => {
    expect(percentileRank(20, ramp)).toBeCloseTo(5, 5);
    expect(percentileRank(155, [100, 155, 200])).toBeCloseTo(50, 5);
  });
  it("is cheap, expensive or normal by rank and distance from typical", () => {
    expect(verdict(20, ramp)).toMatchObject({ verdict: "cheap", typical: 155 });
    expect(verdict(20, ramp)?.rank).toBeCloseTo(5, 5);
    expect(verdict(290, ramp)).toMatchObject({ verdict: "expensive", typical: 155 });
    expect(verdict(290, ramp)?.rank).toBeCloseTo(95, 5);
    expect(verdict(150, ramp)?.verdict).toBe("normal");
    // low rank but not 10% under typical: normal
    expect(verdict(95, Array<number>(30).fill(100))?.verdict).toBe("normal");
    expect(verdict(50, [1, 2, 3, 4, 5, 6])).toBeNull();
  });
});

describe("weekdayProfile", () => {
  // 2026-11-30 is a Monday; Sundays (Dec 6, Dec 13) are at 200, the rest at 100
  const points = Array.from({ length: 14 }, (_, i) => {
    const t = noon("2026-11-30") + i * DAY;
    return { t, value: new Date(t * 1000).getUTCDay() === 0 ? 200 : 100 };
  });
  it("gives % vs the overall mean per weekday and is ready at 2 samples each", () => {
    const p = weekdayProfile(points);
    expect(p.ready).toBe(true);
    expect(p.days).toBe(14);
    expect(p.needDays).toBe(14);
    expect(p.buckets).toHaveLength(7);
    expect(p.buckets[0].pct).toBeCloseTo(75, 3);
    expect(p.buckets[1].pct).toBeCloseTo(-12.5, 3);
    expect(p.buckets[0].samples).toBe(2);
  });
  it("is learning with fewer than 2 samples for any weekday", () => {
    const p = weekdayProfile(points.slice(0, 13));
    expect(p.ready).toBe(false);
    expect(p.days).toBe(13);
    expect(weekdayProfile([]).buckets.every((b) => b.pct === null && b.samples === 0)).toBe(true);
  });
});

describe("hourProfile", () => {
  const start = Date.parse("2026-12-01T00:00:00Z") / 1000;
  const week = Array.from({ length: 7 * 24 }, (_, i) => {
    const t = start + i * 3600;
    const hour = Math.floor(t / 3600) % 24;
    return { t, value: hour === 3 ? 50 : 100, qty: hour === 3 ? 10 : 20 };
  });
  it("gives % vs the overall mean per UTC hour and mean quantity; ready at 7 days", () => {
    const p = hourProfile(week);
    expect(p.ready).toBe(true);
    expect(p.days).toBe(7);
    expect(p.needDays).toBe(7);
    expect(p.buckets).toHaveLength(24);
    expect(p.buckets[3].pct).toBeCloseTo(-48.936, 2);
    expect(p.buckets[3].qty).toBe(10);
    expect(p.buckets[3].samples).toBe(7);
  });
  it("is learning under 7 days", () => {
    const p = hourProfile(week.slice(0, 6 * 24));
    expect(p.ready).toBe(false);
    expect(p.days).toBe(6);
  });
});

describe("turnover", () => {
  it("sums quantity drops per day", () => {
    const pts = [100, 80, 90, 60].map((qty, i) => ({ t: i * 3600, qty }));
    expect(turnover(pts)).toBeCloseTo(400, 5); // 50 units over 3 h
    expect(turnover([{ t: 0, qty: 5 }])).toBeNull();
    expect(
      turnover([
        { t: 0, qty: 5 },
        { t: 60, qty: 1 },
      ]),
    ).toBeNull(); // span under an hour
  });
});

const e = (p10: number): PriceEntry => ({ min: p10, p10, median: p10, quantity: 100, listings: 10, market: null, trend: null });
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
const opts = toOpts({ basis: "p10", cut: 5, vendor: {} });

describe("bestWindow / bestWeekday", () => {
  it("finds the lowest 3 adjacent hours, wrapping midnight", () => {
    const means = Array<number | null>(24).fill(100);
    means[22] = 10;
    means[23] = 10;
    means[0] = 10;
    expect(bestWindow(means, 3, "low")).toBe(22);
    means[5] = 300;
    means[6] = 300;
    means[7] = 300;
    expect(bestWindow(means, 3, "high")).toBe(5);
    // a missing hour only rules out the windows that contain it
    expect(bestWindow([...means.slice(0, 23), null], 3, "low")).toBe(0);
    expect(bestWindow(Array<number | null>(24).fill(null), 3, "low")).toBeNull();
    expect(bestWindow([], 3, "low")).toBeNull();
  });
  it("picks the cheapest weekday once every weekday has 2 samples", () => {
    const pts = Array.from({ length: 28 }, (_, i) => {
      const t = noon("2026-11-30") + i * DAY;
      return { t, value: new Date(t * 1000).getUTCDay() === 2 ? 50 : 100 };
    });
    expect(bestWeekday(pts, "low")).toEqual({ index: 2, ready: true });
    expect(bestWeekday(pts.slice(0, 10), "low")).toEqual({ index: null, ready: false });
  });
});

describe("recipeSeries", () => {
  it("prices each bucket with the shared profit math and nulls incomplete buckets", () => {
    const full = { 2447: e(30), 765: e(20), 3371: e(50), 118: e(200) };
    const partial = { 2447: e(30), 3371: e(50), 118: e(200) }; // 765 not listed that day
    const s = recipeSeries(
      potion,
      [
        { t: 1000, prices: full },
        { t: 2000, prices: partial },
      ],
      opts,
    );
    expect(s).toEqual([
      { t: 1000, cost: 100, product: 190, profit: 90 },
      { t: 2000, cost: null, product: 190, profit: null },
    ]);
  });
  it("applies vendor prices in history buckets", () => {
    const s = recipeSeries(potion, [{ t: 1000, prices: { 2447: e(30), 765: e(20), 3371: e(50), 118: e(200) } }], toOpts({ basis: "p10", cut: 5, vendor: { 3371: 20 } }));
    expect(s[0].cost).toBe(70);
  });
});

describe("recipeHourProfiles", () => {
  it("sums reagent hourly means and values the product after the cut", () => {
    const flat = (v: number) => Array<number | null>(24).fill(v);
    const means = new Map<number, (number | null)[]>([
      [2447, flat(30)],
      [765, flat(20)],
      [3371, flat(50)],
      [118, flat(200)],
    ]);
    means.get(2447)![3] = 10;
    const p = recipeHourProfiles(potion, means, opts);
    expect(p.cost[0]).toBe(100);
    expect(p.cost[3]).toBe(80);
    expect(p.product[0]).toBe(190);
    means.delete(765);
    expect(recipeHourProfiles(potion, means, opts).cost[0]).toBeNull();
  });
});

describe("recipeTiming", () => {
  const series = Array.from({ length: 30 }, (_, i) => {
    const t = (noon("2026-11-13") + i * DAY) * 1000;
    const tue = new Date(t).getUTCDay() === 2;
    const sat = new Date(t).getUTCDay() === 6;
    const cost = tue ? 90 : 120;
    const product = sat ? 260 : 200;
    return { t, cost, product, profit: product - cost };
  });
  const hourCost = Array<number | null>(24).fill(100);
  hourCost[22] = 10;
  hourCost[23] = 10;
  hourCost[0] = 10;
  const hourProduct = Array<number | null>(24).fill(200);
  hourProduct[20] = 300;
  hourProduct[21] = 300;
  hourProduct[22] = 300;
  it("reports now vs typical and the buy and sell windows", () => {
    const r = recipeTiming({ spellId: 2330, now: { cost: 100, product: 190, profit: 90 }, series, hourCost, hourProduct, hourDays: 9 });
    expect(r).toMatchObject({ costNow: 100, costTypical: 120, productNow: 190, productTypical: 200, profitNow: 90, profitTypical: 80 });
    expect(r.buy).toEqual({ weekday: 2, hour: 22, weekdayReady: true, hourReady: true });
    expect(r.sell).toEqual({ weekday: 6, hour: 20, weekdayReady: true, hourReady: true });
  });
  it("marks hours as learning under 7 days and typicals null under 7 points", () => {
    const r = recipeTiming({ spellId: 2330, now: { cost: 100, product: 190, profit: 90 }, series: series.slice(0, 5), hourCost, hourProduct, hourDays: 3 });
    expect(r.profitTypical).toBeNull();
    expect(r.buy.hourReady).toBe(false);
    expect(r.buy.weekdayReady).toBe(false);
  });
  it("is ready but without an hour window when the item is too sparse, once 7 days are in", () => {
    const sparse = Array<number | null>(24).fill(null);
    const r = recipeTiming({ spellId: 2330, now: { cost: 100, product: 190, profit: 90 }, series, hourCost: sparse, hourProduct: sparse, hourDays: 9 });
    expect(r.buy).toEqual({ weekday: 2, hour: null, weekdayReady: true, hourReady: true });
  });
});

describe("opportunities", () => {
  it("keeps recipes at least 1g and 20% above typical, largest gain first", () => {
    const out = opportunities([
      { spellId: 1, profitNow: 20000, profitTypical: 10000 },
      { spellId: 2, profitNow: 10500, profitTypical: 10000 },
      { spellId: 3, profitNow: 1200, profitTypical: 1000 },
      { spellId: 4, profitNow: 20000, profitTypical: 5000 },
      { spellId: 5, profitNow: 90000, profitTypical: 80000 },
      { spellId: 6, profitNow: 50000, profitTypical: null },
    ]);
    expect(out).toEqual([
      { spellId: 4, diff: 15000 },
      { spellId: 1, diff: 10000 },
    ]);
  });
});
