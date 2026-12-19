import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../server/lib/db.ts";
import { dbStats, itemPoints, legacyHistory, migrateAllJsonHistory, migrateJsonHistory, recordSnapshot, withMarket, type Retention } from "../server/lib/price-store.ts";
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

describe("reads", () => {
  function seeded() {
    const db = openDb(":memory:");
    recordSnapshot(db, 1, T0 - 26 * H, s(100), R);
    recordSnapshot(db, 1, T0 - 24 * H, s(100), R);
    recordSnapshot(db, 1, T0 - 2 * H, s(140), R);
    recordSnapshot(db, 1, T0, s(150), R);
    return db;
  }
  it("computes trend vs ~24h ago and a recency-weighted market value", () => {
    const db = seeded();
    const e = withMarket(db, 1, s(150), T0)["2589"];
    expect(e.trend).toBeCloseTo(50, 5);
    expect(e.market).toBeGreaterThan(100);
    expect(e.market).toBeLessThan(150);
    expect(withMarket(db, 1, { "404": s(10)["2589"] }, T0)["404"]).toMatchObject({ market: null, trend: null });
  });
  it("has no trend when the only older snapshot is more than 30 h old", () => {
    const db = openDb(":memory:");
    recordSnapshot(db, 1, T0 - 40 * H, s(100), R);
    recordSnapshot(db, 1, T0, s(150), R);
    expect(withMarket(db, 1, s(150), T0)["2589"].trend).toBeNull();
  });
  it("caches per latest snapshot and stats object, and invalidates on write", () => {
    const db = seeded();
    const stats = s(150);
    const a = withMarket(db, 1, stats, T0);
    expect(withMarket(db, 1, stats, T0)).toBe(a);
    expect(withMarket(db, 1, s(150), T0)).toEqual(a);
    recordSnapshot(db, 1, T0 + H, s(160), R);
    expect(withMarket(db, 1, stats, T0 + H)).not.toBe(a);
  });
  it("returns points per range in milliseconds", () => {
    const db = seeded();
    expect(itemPoints(db, 1, 2589, "24h", T0)).toHaveLength(3);
    expect(itemPoints(db, 1, 2589, "7d", T0)).toHaveLength(4);
    const daily = itemPoints(db, 1, 2589, "30d", T0);
    expect(daily.map((p) => p.t)).toEqual([Date.parse("2026-11-21T12:00:00Z"), Date.parse("2026-11-22T12:00:00Z")]);
    expect(daily[1]).toEqual({ t: Date.parse("2026-11-22T12:00:00Z"), min: 135, p10: 145, median: 155, quantity: 100, listings: null });
    expect(itemPoints(db, 1, 404, "1y", T0)).toEqual([]);
  });
  it("serves the legacy history shape", () => {
    const db = seeded();
    const h = legacyHistory(db, 1, 2589, T0);
    expect(h.hourly[3]).toEqual({ t: T0 * 1000, min: 145, p10: 150, median: 160, quantity: 100, listings: 5 });
    expect(h.daily).toHaveLength(2);
    expect(legacyHistory(db, 1, 404, T0)).toEqual({ hourly: [], daily: [] });
  });
  it("reports row counts and size", () => {
    const st = dbStats(seeded());
    expect(st).toMatchObject({ hourlyRows: 4, dailyRows: 2 });
    expect(st.bytes).toBeGreaterThan(0);
  });
});

describe("migrateJsonHistory", () => {
  const legacy = {
    houseId: 1,
    hourly: [
      { t: (T0 - H) * 1000, items: { "2589": [95, 100, 50] } },
      { t: T0 * 1000, items: { "2589": [105, 110, 40], "765": [10, 12, 7] } },
    ],
    daily: [{ day: "2026-11-21", t: Date.parse("2026-11-21T12:00:00Z"), items: { "2589": [90, 98, 45] } }],
  };
  const tmpFile = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fc-migrate-"));
    const file = path.join(dir, "1.json");
    fs.writeFileSync(file, JSON.stringify(legacy));
    return file;
  };
  it("inserts hourly and daily points, marks them, and renames the file", () => {
    const db = openDb(":memory:");
    const file = tmpFile();
    expect(migrateJsonHistory(db, 1, file)).toEqual({ hourly: 3, daily: 1 });
    expect(rows(db, "SELECT t, min, p10, median, qty, listings FROM hourly WHERE item=2589 ORDER BY t")).toEqual([
      { t: T0 - H, min: 95, p10: 100, median: null, qty: 50, listings: null },
      { t: T0, min: 105, p10: 110, median: null, qty: 40, listings: null },
    ]);
    expect(rows(db, "SELECT day, p10, samples FROM daily")).toEqual([{ day: "2026-11-21", p10: 98, samples: 0 }]);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(`${file}.migrated`)).toBe(true);
  });
  it("does nothing when the house already has rows or the file is missing", () => {
    const db = openDb(":memory:");
    recordSnapshot(db, 1, T0, s(100), R);
    const file = tmpFile();
    expect(migrateJsonHistory(db, 1, file)).toBeNull();
    expect(fs.existsSync(file)).toBe(true);
    expect(migrateJsonHistory(db, 1, path.join(path.dirname(file), "nope.json"))).toBeNull();
  });
});

describe("migrateAllJsonHistory", () => {
  it("migrates every <house>.json in the folder and reports per house", () => {
    const db = openDb(":memory:");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fc-migrate-all-"));
    const point = { t: T0 * 1000, items: { "2589": [95, 100, 50] } };
    fs.writeFileSync(path.join(dir, "110.json"), JSON.stringify({ houseId: 110, hourly: [point], daily: [] }));
    fs.writeFileSync(path.join(dir, "111.json"), JSON.stringify({ houseId: 111, hourly: [point, { ...point, t: (T0 + H) * 1000 }], daily: [] }));
    fs.writeFileSync(path.join(dir, "notes.txt"), "ignore me");
    expect(migrateAllJsonHistory(db, dir)).toEqual([
      { house: 110, hourly: 1, daily: 0 },
      { house: 111, hourly: 2, daily: 0 },
    ]);
    expect(fs.readdirSync(dir).sort()).toEqual(["110.json.migrated", "111.json.migrated", "notes.txt"]);
    expect(migrateAllJsonHistory(db, dir)).toEqual([]);
    expect(migrateAllJsonHistory(db, path.join(dir, "missing"))).toEqual([]);
  });
});
