import type { DatabaseSync } from "node:sqlite";
import type { ItemStats } from "../../shared/types.ts";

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
