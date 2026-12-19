import { describe, expect, it } from "vitest";
import { openDb } from "../server/lib/db.ts";
import { recordSnapshot, type Retention } from "../server/lib/price-store.ts";
import type { ItemStats } from "../shared/types.ts";

const H = 3600;
const T0 = Date.UTC(2026, 10, 22, 20) / 1000; // 2026-11-22T20:00:00Z
const R: Retention = { hourlyDays: 30, dailyDays: 400 };
const s = (p10: number): Record<string, ItemStats> => ({ "2589": { min: p10 - 5, p10, median: p10 + 10, quantity: 100, listings: 5 } });
const rows = (db: ReturnType<typeof openDb>, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];

describe("recordSnapshot", () => {
  it("stores hourly rows and rolls up each UTC day", () => {
    const db = openDb(":memory:");
    recordSnapshot(db, 1, T0 - 26 * H, s(100), R);
    recordSnapshot(db, 1, T0 - 24 * H, s(100), R);
    recordSnapshot(db, 1, T0 - 2 * H, s(140), R);
    recordSnapshot(db, 1, T0, s(150), R);
    expect(rows(db, "SELECT COUNT(*) AS n FROM hourly")[0].n).toBe(4);
    expect(rows(db, "SELECT day FROM daily ORDER BY day").map((r) => r.day)).toEqual(["2026-11-21", "2026-11-22"]);
    expect(rows(db, "SELECT min, p10, median, qty, samples FROM daily WHERE day='2026-11-22'")[0]).toEqual({ min: 135, p10: 145, median: 155, qty: 100, samples: 2 });
  });

  it("replaces a snapshot recorded at the same second", () => {
    const db = openDb(":memory:");
    recordSnapshot(db, 1, T0, s(100), R);
    recordSnapshot(db, 1, T0, s(120), R);
    expect(rows(db, "SELECT p10 FROM hourly")).toEqual([{ p10: 120 }]);
    expect(rows(db, "SELECT p10, samples FROM daily")).toEqual([{ p10: 120, samples: 1 }]);
  });

  it("prunes hourly and daily rows beyond the retention", () => {
    const db = openDb(":memory:");
    const r: Retention = { hourlyDays: 7, dailyDays: 7 };
    recordSnapshot(db, 1, T0 - 10 * 24 * H, s(100), r);
    recordSnapshot(db, 1, T0, s(100), r);
    expect(rows(db, "SELECT COUNT(*) AS n FROM hourly")[0].n).toBe(1);
    expect(rows(db, "SELECT COUNT(*) AS n FROM daily")[0].n).toBe(1);
  });

  it("keeps houses apart", () => {
    const db = openDb(":memory:");
    recordSnapshot(db, 1, T0, s(100), R);
    recordSnapshot(db, 2, T0, s(300), R);
    expect(rows(db, "SELECT house, p10 FROM daily ORDER BY house")).toEqual([
      { house: 1, p10: 100 },
      { house: 2, p10: 300 },
    ]);
  });
});
