import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { HistoryPoint, HistoryRange, ItemStats, PriceEntry } from "../../shared/types.ts";

/**
 * Writes to the price database: one transaction per snapshot that inserts the
 * hourly rows, re-rolls that UTC day for the items in the snapshot, and prunes
 * rows beyond the retention.
 */
export interface Retention {
  hourlyDays: number;
  dailyDays: number;
}

const DAY = 86_400;

/** 'YYYY-MM-DD' of a unix-seconds timestamp, UTC. */
export const dayOf = (tSec: number) => new Date(tSec * 1000).toISOString().slice(0, 10);

/** Middle value; even count → rounded mean of the two middles; empty → null. */
export function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

const listeners = new Set<() => void>();
/** Register a callback run whenever the data changes (caches in other modules). */
export function onInvalidate(cb: () => void) {
  listeners.add(cb);
}
export function invalidateCaches() {
  for (const cb of listeners) cb();
}

function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

interface HourlyRow {
  item: number;
  min: number;
  p10: number;
  median: number | null;
  qty: number;
}

/** Recompute the daily row of `day` for the given items from that day's hourly rows. */
function rollupDay(db: DatabaseSync, house: number, day: string, items: number[]) {
  if (!items.length) return;
  const dayStart = Date.parse(`${day}T00:00:00Z`) / 1000;
  const wanted = new Set(items);
  const hourly = db
    .prepare("SELECT item, min, p10, median, qty FROM hourly WHERE house = ? AND t >= ? AND t < ? ORDER BY item")
    .all(house, dayStart, dayStart + DAY) as unknown as HourlyRow[];
  const upsert = db.prepare(
    "INSERT OR REPLACE INTO daily (house, item, day, min, p10, median, qty, samples) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  let i = 0;
  while (i < hourly.length) {
    const item = hourly[i].item;
    const group: HourlyRow[] = [];
    while (i < hourly.length && hourly[i].item === item) group.push(hourly[i++]);
    if (!wanted.has(item)) continue;
    const mins = group.map((r) => r.min);
    const p10 = medianOf(group.map((r) => r.p10))!;
    const median = medianOf(group.map((r) => r.median).filter((m): m is number => m != null));
    const qty = Math.round(group.reduce((sum, r) => sum + r.qty, 0) / group.length);
    upsert.run(house, item, day, Math.min(...mins), p10, median, qty, group.length);
  }
}

export function recordSnapshot(db: DatabaseSync, house: number, tSec: number, items: Record<string, ItemStats>, retention: Retention) {
  transaction(db, () => {
    const insert = db.prepare(
      "INSERT OR REPLACE INTO hourly (house, item, t, min, p10, median, qty, listings) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const ids: number[] = [];
    for (const [id, s] of Object.entries(items)) {
      const item = Number(id);
      ids.push(item);
      insert.run(house, item, tSec, s.min, s.p10, s.median, s.quantity, s.listings);
    }
    rollupDay(db, house, dayOf(tSec), ids);
    db.prepare("DELETE FROM hourly WHERE house = ? AND t < ?").run(house, tSec - retention.hourlyDays * DAY);
    db.prepare("DELETE FROM daily WHERE house = ? AND day < ?").run(house, dayOf(tSec - retention.dailyDays * DAY));
  });
  invalidateCaches();
}

// ---------------------------------------------------------------------------
// One-time migration of the old JSON history (server/lib/history.ts format)

type Triple = [number, number, number]; // [min, p10, quantity]
interface LegacyPoint {
  t: number; // milliseconds
  items: Record<string, Triple>;
}
interface LegacyHistory {
  hourly?: LegacyPoint[];
  daily?: (LegacyPoint & { day: string })[];
}

/**
 * Import data/history/<house>.json into the database once, then rename it to .migrated.
 * Returns null (and leaves the file alone) when the file is missing or the house already has hourly rows.
 * Migrated rows have no median/listings; daily rows get samples = 0 as the marker.
 */
export function migrateJsonHistory(db: DatabaseSync, house: number, file: string): { hourly: number; daily: number } | null {
  if (!fs.existsSync(file)) return null;
  const existing = db.prepare("SELECT 1 FROM hourly WHERE house = ? LIMIT 1").get(house);
  if (existing) return null;
  const legacy = JSON.parse(fs.readFileSync(file, "utf8")) as LegacyHistory;
  const counts = transaction(db, () => {
    const insertHourly = db.prepare(
      "INSERT OR IGNORE INTO hourly (house, item, t, min, p10, median, qty, listings) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL)",
    );
    const insertDaily = db.prepare(
      "INSERT OR IGNORE INTO daily (house, item, day, min, p10, median, qty, samples) VALUES (?, ?, ?, ?, ?, NULL, ?, 0)",
    );
    let hourly = 0;
    let daily = 0;
    for (const p of legacy.hourly ?? []) {
      const t = Math.floor(p.t / 1000);
      for (const [id, [min, p10, qty]] of Object.entries(p.items)) hourly += Number(insertHourly.run(house, Number(id), t, min, p10, qty).changes);
    }
    for (const d of legacy.daily ?? []) {
      for (const [id, [min, p10, qty]] of Object.entries(d.items)) daily += Number(insertDaily.run(house, Number(id), d.day, min, p10, qty).changes);
    }
    return { hourly, daily };
  });
  fs.renameSync(file, `${file}.migrated`);
  invalidateCaches();
  return counts;
}

/** Migrate every `<house>.json` in the history folder (tracked or not); returns what was imported. */
export function migrateAllJsonHistory(db: DatabaseSync, dir: string): { house: number; hourly: number; daily: number }[] {
  if (!fs.existsSync(dir)) return [];
  const out: { house: number; hourly: number; daily: number }[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const m = /^(\d+)\.json$/.exec(name);
    if (!m) continue;
    const house = Number(m[1]);
    const result = migrateJsonHistory(db, house, path.join(dir, name));
    if (result) out.push({ house, ...result });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reads

const noonOf = (day: string) => Date.parse(`${day}T12:00:00Z`) / 1000;

/** Unix seconds of the newest snapshot recorded for a house, or null. */
export function latestSnapshotT(db: DatabaseSync, house: number): number | null {
  const row = db.prepare("SELECT MAX(t) AS t FROM hourly WHERE house = ?").get(house) as { t: number | null } | undefined;
  return row?.t ?? null;
}

/** Market value per item: 0.85^age-weighted average of the daily p10 over the last 14 days. */
function marketValues(db: DatabaseSync, house: number, nowSec: number): Map<number, number> {
  const rows = db
    .prepare("SELECT item, day, p10 FROM daily WHERE house = ? AND day >= ?")
    .all(house, dayOf(nowSec - 15 * DAY)) as unknown as { item: number; day: string; p10: number }[];
  const acc = new Map<number, { sum: number; weights: number }>();
  for (const r of rows) {
    const age = Math.floor((nowSec - noonOf(r.day)) / DAY);
    if (age > 14) continue;
    const w = 0.85 ** Math.max(age, 0);
    const a = acc.get(r.item) ?? { sum: 0, weights: 0 };
    a.sum += r.p10 * w;
    a.weights += w;
    acc.set(r.item, a);
  }
  const out = new Map<number, number>();
  for (const [item, a] of acc) if (a.weights) out.set(item, Math.round(a.sum / a.weights));
  return out;
}

/** p10 per item at the snapshot closest to 24 h ago, between 18 h and 30 h old (bounded so the index is not sorted whole). */
function dayOldP10(db: DatabaseSync, house: number, nowSec: number): Map<number, number> {
  const ref = db
    .prepare("SELECT t FROM hourly WHERE house = ? AND t BETWEEN ? AND ? ORDER BY ABS(t - ?) LIMIT 1")
    .get(house, nowSec - 30 * 3600, nowSec - 18 * 3600, nowSec - DAY) as { t: number } | undefined;
  if (!ref) return new Map();
  const rows = db.prepare("SELECT item, p10 FROM hourly WHERE house = ? AND t = ?").all(house, ref.t) as unknown as { item: number; p10: number }[];
  return new Map(rows.map((r) => [r.item, r.p10]));
}

interface MarketCacheEntry {
  latestT: number;
  market: Map<number, number>;
  old: Map<number, number>;
  /** Output per stats object: the store passes the same snapshot object until the next refresh */
  outputs: WeakMap<Record<string, ItemStats>, Record<string, PriceEntry>>;
}
const marketCache = new Map<number, MarketCacheEntry>();
onInvalidate(() => marketCache.clear());

/** Current stats plus market value and 24 h trend. The queries run once per house and snapshot; the result is reused for the same stats object. */
export function withMarket(db: DatabaseSync, house: number, stats: Record<string, ItemStats>, nowSec: number): Record<string, PriceEntry> {
  const latestT = latestSnapshotT(db, house) ?? 0;
  let entry = marketCache.get(house);
  if (!entry || entry.latestT !== latestT) {
    entry = { latestT, market: marketValues(db, house, nowSec), old: dayOldP10(db, house, nowSec), outputs: new WeakMap() };
    marketCache.set(house, entry);
  }
  const cached = entry.outputs.get(stats);
  if (cached) return cached;
  const out: Record<string, PriceEntry> = {};
  for (const [id, s] of Object.entries(stats)) {
    const item = Number(id);
    const prev = entry.old.get(item);
    out[id] = { ...s, market: entry.market.get(item) ?? null, trend: prev ? ((s.p10 - prev) / prev) * 100 : null };
  }
  entry.outputs.set(stats, out);
  return out;
}

interface HourlyPointRow {
  t: number;
  min: number;
  p10: number;
  median: number | null;
  qty: number;
  listings: number | null;
}
interface DailyPointRow {
  day: string;
  min: number;
  p10: number;
  median: number | null;
  qty: number;
}

function hourlyPoints(db: DatabaseSync, house: number, item: number, fromSec: number): HistoryPoint[] {
  const rows = db
    .prepare("SELECT t, min, p10, median, qty, listings FROM hourly WHERE house = ? AND item = ? AND t >= ? ORDER BY t")
    .all(house, item, fromSec) as unknown as HourlyPointRow[];
  return rows.map((r) => ({ t: r.t * 1000, min: r.min, p10: r.p10, median: r.median, quantity: r.qty, listings: r.listings }));
}

function dailyPoints(db: DatabaseSync, house: number, item: number, fromDay: string): HistoryPoint[] {
  const rows = db
    .prepare("SELECT day, min, p10, median, qty FROM daily WHERE house = ? AND item = ? AND day >= ? ORDER BY day")
    .all(house, item, fromDay) as unknown as DailyPointRow[];
  return rows.map((r) => ({ t: noonOf(r.day) * 1000, min: r.min, p10: r.p10, median: r.median, quantity: r.qty, listings: null }));
}

const RANGE_DAYS: Record<HistoryRange, number> = { "24h": 1, "7d": 7, "30d": 30, "1y": 365 };

/** Points for the Item page chart: hourly for 24h/7d, daily for 30d/1y. */
export function itemPoints(db: DatabaseSync, house: number, item: number, range: HistoryRange, nowSec: number): HistoryPoint[] {
  const from = nowSec - RANGE_DAYS[range] * DAY;
  return range === "24h" || range === "7d" ? hourlyPoints(db, house, item, from) : dailyPoints(db, house, item, dayOf(from));
}

/** The old /api/history shape: hourly points of the last 72 h and every daily point. */
export function legacyHistory(db: DatabaseSync, house: number, item: number, nowSec: number): { hourly: HistoryPoint[]; daily: HistoryPoint[] } {
  return { hourly: hourlyPoints(db, house, item, nowSec - 3 * DAY), daily: dailyPoints(db, house, item, "0000-00-00") };
}

export function dbStats(db: DatabaseSync): { hourlyRows: number; dailyRows: number; bytes: number } {
  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const pages = (db.prepare("PRAGMA page_count").get() as { page_count: number }).page_count;
  const pageSize = (db.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
  return { hourlyRows: count("hourly"), dailyRows: count("daily"), bytes: pages * pageSize };
}
