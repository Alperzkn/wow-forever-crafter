import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../server/lib/db.ts";

describe("openDb", () => {
  it("creates the schema and records version 1", () => {
    const db = openDb(":memory:");
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toEqual(["daily", "hourly", "meta"]);
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()).toEqual({ value: "1" });
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE '%_house_%' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(indexes).toEqual(["daily_house_day", "hourly_house_t"]);
  });

  it("is idempotent on an existing file", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fc-db-")), "prices.sqlite");
    openDb(file).close();
    const again = openDb(file); // CREATE ... IF NOT EXISTS and INSERT OR IGNORE must not throw or duplicate
    expect(again.prepare("SELECT COUNT(*) AS n FROM meta").get()).toEqual({ n: 1 });
    expect(again.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    again.close();
  });
});
