import { DatabaseSync } from "node:sqlite";

/**
 * Price history database (data/prices.sqlite). Schema version 1:
 *  - hourly: one row per snapshot × item, kept HOURLY_DAYS
 *  - daily:  one roll-up per UTC day × item, kept DAILY_DAYS
 *  - meta:   key/value, holds schema_version
 * All times are unix seconds; `day` is 'YYYY-MM-DD' UTC; money is copper.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS hourly (
  house INTEGER NOT NULL, item INTEGER NOT NULL, t INTEGER NOT NULL,
  min INTEGER NOT NULL, p10 INTEGER NOT NULL, median INTEGER, qty INTEGER NOT NULL, listings INTEGER,
  PRIMARY KEY (house, item, t)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS hourly_house_t ON hourly (house, t);
CREATE TABLE IF NOT EXISTS daily (
  house INTEGER NOT NULL, item INTEGER NOT NULL, day TEXT NOT NULL,
  min INTEGER NOT NULL, p10 INTEGER NOT NULL, median INTEGER, qty INTEGER NOT NULL, samples INTEGER NOT NULL,
  PRIMARY KEY (house, item, day)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS daily_house_day ON daily (house, day);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1');
`;

/** Open (and create if needed) the price database. Pass ":memory:" in tests. */
export function openDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  if (file !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
  }
  db.exec(SCHEMA);
  return db;
}
