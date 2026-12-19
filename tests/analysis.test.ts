import { describe, expect, it } from "vitest";
import { hourProfile, percentileRank, turnover, typicalPrice, verdict, weekdayProfile } from "../shared/analysis.ts";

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
