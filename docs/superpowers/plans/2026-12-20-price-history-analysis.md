# Price History in SQLite and Market Analysis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep 30 days of hourly and 400 days of daily prices per item in SQLite, and use that history for an Item page, recipe timing on the Crafting page, and a Market page of today's opportunities.

**Architecture:** `server/lib/history.ts` (one JSON file per house) is replaced by `server/lib/db.ts` + `server/lib/price-store.ts` over `node:sqlite`; the existing JSON history is migrated once at start. All statistics live in pure functions in `shared/analysis.ts` (tested over arrays); `server/lib/analysis.ts` fills the arrays from SQL and caches per snapshot. Analysis endpoints are POSTs carrying the browser's basis, cut, vendor prices and known recipes so the server computes "now" and "typical" with the same `shared/profit.ts` the Crafting page uses. The UI gains an Item page and a Market page, switched by `page` in the zustand store like the others.

**Tech Stack:** Node 22.13 `node:sqlite` (`DatabaseSync`, WAL), Hono, React 19, zustand, TanStack Query, Recharts 3 (`ComposedChart`, `BarChart`, `LineChart`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-price-history-analysis-design.md`

## Global Constraints

- Money is integer copper. The database stores unix **seconds**; every API field named `t` is **milliseconds** (the UI keeps `new Date(p.t)`).
- Daily rows keep the day as `'YYYY-MM-DD'` UTC; a daily point's API `t` is noon UTC of that day (`Date.parse(day + "T12:00:00Z")`), as today.
- Hour-of-day buckets are UTC on the server (`Math.floor(t / 3600) % 24`); weekday buckets are `new Date(t * 1000).getUTCDay()` (0 = Sunday). The UI relabels to the browser's zone.
- Missing data is shown as missing (`—`, `+?`, "Learning"), never guessed. A null in a series stays null.
- Thresholds, verbatim from the spec: typical needs ≥ 7 of the last 30 daily values; weekday profile ready when every weekday has ≥ 2 samples (UI copy "Learning: n of 14 days"); hour profile ready when ≥ 7 distinct UTC days of hourly points (UI copy "Learning: n of 7 days"); cheap = rank ≤ 25 % and now ≤ 0.9 × typical; expensive = rank ≥ 75 % and now ≥ 1.1 × typical; opportunity = profitNow − profitTypical ≥ max(10 000 copper, 20 % of typical); market value = Σ 0.85^age × p10 / Σ 0.85^age over daily rows ≤ 14 days old; trend = p10 vs the hourly snapshot closest to 24 h ago that is ≥ 18 h old.
- Env: new `HOURLY_DAYS` (default 30) and `DAILY_DAYS` (default 400); `HISTORY_DAYS` is ignored with one startup log line. `package.json` `engines.node` is `>=22.13`. Database file: `data/prices.sqlite` (under `DATA_DIR`).
- Never read, print or commit `.env`.
- After every task: `npm run typecheck && npm test`; after UI tasks also `npm run build` and the design gate on each edited/created `src/**/*.tsx`: `node /Users/alperzkn/.claude/plugins/cache/ux-ui-agent-skills/ux-ui-agent-skills/2.9.8/scripts/gate.mjs verify_states.mjs <file>` must end with `OK`.
- No browser automation is available: UI tasks are verified by typecheck, build, the gate, and a manual check against demo data (`DATA_DIR=/tmp/fc-demo npx tsx tests/make-demo-data.ts`, then `DATA_DIR=/tmp/fc-demo BLIZZARD_CLIENT_ID=x BLIZZARD_CLIENT_SECRET=x REFRESH_MINUTES=0 npx tsx server/index.ts` and `npx vite`).
- Commit after each task with a conventional message ending in `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

## Review Focus

1. **Two snapshots with the same second** (a manual refresh right after the hourly one, or a retried fetch) must not throw on the primary key and must leave one hourly row with the newer values. Test in Task 2.
2. **An item missing from one day's snapshots** (nothing listed) must produce a null bucket in recipe series and `now: null` with no verdict on the Item page, never a zero or a carried-forward price. Tests in Tasks 7 and 8.
3. **Migration run twice or against a house that already has rows** must not duplicate rows and must leave the JSON file alone. Test in Task 4.
4. **Vendor prices in the history series**: a reagent a vendor sells must use `min(AH, vendor)` in every historical bucket, as it does for "now", or "typical" would be inflated. Test in Task 7.
5. **Time zone of the labels**: a window computed as Sunday 22:00 UTC is Monday 01:00 in Istanbul; the label must move the weekday with the hour. Test in Task 10.
6. **Bad POST bodies** (`basis: "avg"`, `cut: 101`, vendor values that are not numbers) must return 400, not a 500 from deep inside profit math. Test in Task 8.

---

## File Structure

| File | Responsibility |
|------|----------------|
| `server/lib/db.ts` (new) | Open `DatabaseSync`, pragmas, schema v1 in `meta` |
| `server/lib/price-store.ts` (new) | Writes (`recordSnapshot`, `migrateJsonHistory`) and snapshot-level reads (`withMarket`, `itemPoints`, `legacyHistory`, `dbStats`) |
| `shared/analysis.ts` (new) | Pure statistics: typical, verdict, profiles, turnover, windows, recipe series/timing, opportunities |
| `server/lib/analysis.ts` (new) | SQL → arrays → `shared/analysis.ts`; `parseAnalysisRequest`; per-snapshot cache |
| `shared/windows.ts` (new) | `formatWindow`: UTC weekday/hour → local label |
| `shared/types.ts` | `HistoryPoint` gains nullable `median`/`listings`; new analysis types; `StatusResponse.db` |
| `server/config.ts` | `hourlyDays`, `dailyDays`, `paths.db`, `legacyHistoryDays` |
| `server/lib/store.ts` | Uses the database instead of `history.ts`; exports `getDb()` |
| `server/index.ts` | New routes; recipes kept in memory; legacy `/api/history` from SQLite |
| `server/lib/history.ts` | **Deleted** in Task 5 |
| `tests/make-demo-data.ts`, `tests/prices.test.ts` | Move off `history.ts` |
| `src/store/settings.ts` | `Page` adds `item`, `market`; `itemPage`, `previousPage`, `openItem`, `goBack`, `market` filters |
| `src/lib/api.ts` | New endpoints and hooks, `useAnalysisRequest` |
| `src/components/item-name.tsx` | Plain click opens the Item page; modifier click keeps Wowhead |
| `src/pages/item.tsx` (new), `src/pages/market.tsx` (new) | New pages |
| `src/pages/crafting.tsx`, `src/pages/prices.tsx`, `src/pages/settings.tsx`, `src/App.tsx` | Column + Timing block; dialog removed; status line; nav + routing |
| `README.md`, `CLAUDE.md`, `.env.example`, `package.json` | Docs, env, engines |

---

### Task 1: Database module, config and engines

**Files:**
- Create: `server/lib/db.ts`
- Modify: `server/config.ts`, `package.json`, `.env.example`
- Test: `tests/db.test.ts`

**Interfaces:**
- Produces: `openDb(file: string): DatabaseSync` (from `node:sqlite`); `config.hourlyDays: number`, `config.dailyDays: number`, `config.legacyHistoryDays: boolean`, `paths.db: string`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/db.test.ts
import { describe, expect, it } from "vitest";
import { openDb } from "../server/lib/db.ts";

describe("openDb", () => {
  it("creates the schema and records version 1", () => {
    const db = openDb(":memory:");
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => (r as { name: string }).name);
    expect(tables).toEqual(["daily", "hourly", "meta"]);
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()).toEqual({ value: "1" });
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE '%_house_%' ORDER BY name").all().map((r) => (r as { name: string }).name);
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
```
(with `import fs from "node:fs"; import os from "node:os"; import path from "node:path";` at the top)
```ts
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/db.test.ts`
Expected: FAIL, cannot find module `../server/lib/db.ts`.

- [ ] **Step 3: Implement `openDb(file: string): DatabaseSync` in `server/lib/db.ts`**

`import { DatabaseSync } from "node:sqlite"`. For a file path (not `":memory:"`): `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`. Then the schema from the spec verbatim, each statement `IF NOT EXISTS`, and `INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1')`. `hourly` and `daily` are `WITHOUT ROWID` with the spec's primary keys and the two indexes `hourly_house_t (house, t)` and `daily_house_day (house, day)`.

- [ ] **Step 4: Config and package changes**

In `server/config.ts`: replace `historyDays: num("HISTORY_DAYS", 30)` with `hourlyDays: num("HOURLY_DAYS", 30)`, `dailyDays: num("DAILY_DAYS", 400)`, and add `legacyHistoryDays: (process.env.HISTORY_DAYS ?? "").trim() !== ""`. Add `db: path.join(config.dataDir, "prices.sqlite")` to `paths`. Keep the `paths.history` directory (migration reads from it).
In `package.json`: `"engines": { "node": ">=22.13" }`.
In `.env.example`: replace the `HISTORY_DAYS=30` line with `HOURLY_DAYS=30` and `DAILY_DAYS=400`, each with a one-line comment (hourly points kept this many days; daily points kept this many days).

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run tests/db.test.ts && npm run typecheck`
Expected: db tests PASS; typecheck fails only in `server/lib/store.ts` on `config.historyDays` (fixed in Task 5). If it fails elsewhere, fix it now.

- [ ] **Step 6: Commit**

```bash
git add server/lib/db.ts server/config.ts package.json .env.example tests/db.test.ts
git commit -m "feat(db): open data/prices.sqlite with schema v1; HOURLY_DAYS and DAILY_DAYS replace HISTORY_DAYS"
```

---

### Task 2: Record snapshots with daily rollup and retention

**Files:**
- Create: `server/lib/price-store.ts`
- Test: `tests/price-store.test.ts`

**Interfaces:**
- Consumes: `openDb` (Task 1); `ItemStats` from `shared/types.ts`.
- Produces: `interface Retention { hourlyDays: number; dailyDays: number }`; `recordSnapshot(db: DatabaseSync, house: number, tSec: number, items: Record<string, ItemStats>, retention: Retention): void`; `dayOf(tSec: number): string` (exported helper, `'YYYY-MM-DD'` UTC); `medianOf(values: number[]): number | null` (sorted middle; even count → `Math.round` of the mean of the two middles; empty → null).

- [ ] **Step 1: Write the failing tests**

```ts
// tests/price-store.test.ts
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
    expect(rows(db, "SELECT house, p10 FROM daily ORDER BY house")).toEqual([{ house: 1, p10: 100 }, { house: 2, p10: 300 }]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/price-store.test.ts`
Expected: FAIL, cannot find module `../server/lib/price-store.ts`.

- [ ] **Step 3: Implement `recordSnapshot` in `server/lib/price-store.ts`**

One transaction (`db.exec("BEGIN")` … `COMMIT`, `ROLLBACK` on throw): `INSERT OR REPLACE INTO hourly` per item with a prepared statement; then recompute the daily row of `dayOf(tSec)` for the items in this snapshot only: read that day's hourly rows for those items (`SELECT item, min, p10, median, qty FROM hourly WHERE house=? AND t>=? AND t<? ORDER BY item`, day bounds from `Date.UTC`), group in JS, and `INSERT OR REPLACE INTO daily` with `min = MIN`, `p10 = medianOf(p10s)`, `median = medianOf(non-null medians)` (null when none), `qty = Math.round(mean)`, `samples = count`. Then `DELETE FROM hourly WHERE house=? AND t < ?` (tSec − hourlyDays × 86400) and `DELETE FROM daily WHERE house=? AND day < ?` (`dayOf(tSec − dailyDays × 86400)`). Export `dayOf` and `medianOf`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/price-store.test.ts`
Expected: 4 PASS.

- [ ] **Step 5: Commit**

```bash
git add server/lib/price-store.ts tests/price-store.test.ts
git commit -m "feat(db): recordSnapshot writes hourly rows, rolls up the day and prunes by retention"
```

---

### Task 3: Market value, trend, item points and database stats from SQLite

**Files:**
- Modify: `server/lib/price-store.ts`, `shared/types.ts`
- Test: `tests/price-store.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces (all `t` in the returned points are **milliseconds**):
  - `shared/types.ts`: `HistoryPoint { t: number; min: Copper; p10: Copper; median: Copper | null; quantity: number; listings: number | null }`; `type HistoryRange = "24h" | "7d" | "30d" | "1y"`; `HISTORY_RANGES: readonly HistoryRange[]`; `interface DbStatus { hourlyRows: number; dailyRows: number; bytes: number; hourlyDays: number; dailyDays: number }`; `StatusResponse.db: DbStatus`.
  - `price-store.ts`: `withMarket(db, house, stats: Record<string, ItemStats>, nowSec): Record<string, PriceEntry>` (cached per `(house, latest hourly t)`, cache cleared by `recordSnapshot` and `invalidateCaches()`); `latestSnapshotT(db, house): number | null` (seconds); `itemPoints(db, house, item: number, range: HistoryRange, nowSec): HistoryPoint[]` (hourly for 24h/7d, daily for 30d/1y, ascending); `legacyHistory(db, house, item, nowSec): { hourly: HistoryPoint[]; daily: HistoryPoint[] }` (hourly last 72 h, daily all); `dbStats(db): { hourlyRows: number; dailyRows: number; bytes: number }` (`bytes = page_count × page_size`).

- [ ] **Step 1: Write the failing tests** (append to `tests/price-store.test.ts`; import the new functions)

```ts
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
  it("caches per latest snapshot and invalidates on write", () => {
    const db = seeded();
    const a = withMarket(db, 1, s(150), T0);
    expect(withMarket(db, 1, s(150), T0)).toBe(a);
    recordSnapshot(db, 1, T0 + H, s(160), R);
    expect(withMarket(db, 1, s(160), T0 + H)).not.toBe(a);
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/price-store.test.ts`
Expected: FAIL on missing exports.

- [ ] **Step 3: Types, then implement the reads in `server/lib/price-store.ts`**

`shared/types.ts`: change `HistoryPoint` as above, add `HistoryRange`, `HISTORY_RANGES`, `DbStatus`, and `db: DbStatus` on `StatusResponse` (the server fills it in Task 5).
Market: `SELECT item, day, p10 FROM daily WHERE house=? AND day>=?` for the last 15 days, age = `Math.floor((nowSec − noonSec(day)) / 86400)`, skip age > 14, weight `0.85 ** Math.max(age, 0)`, `Math.round(sum / weights)`, null when no rows. Trend: `SELECT t FROM hourly WHERE house=? AND t<=? ORDER BY ABS(t-?) LIMIT 1` with `nowSec − 18 h` and `nowSec − 24 h`; then `SELECT item, p10 FROM hourly WHERE house=? AND t=?`; trend `(current − old) / old × 100`, null when no old row or old p10 is 0. Daily rows with a `listings` column do not exist; daily points carry `listings: null` and `quantity: qty`. Ranges: `24h`/`7d` → hourly `t >= nowSec − 86400 × {1, 7}`; `30d`/`1y` → daily `day >= dayOf(nowSec − 86400 × {30, 365})`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/price-store.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/lib/price-store.ts shared/types.ts tests/price-store.test.ts
git commit -m "feat(db): market value, 24h trend, ranged item points and stats from SQLite"
```

---

### Task 4: Migrate the JSON history once

**Files:**
- Modify: `server/lib/price-store.ts`
- Test: `tests/price-store.test.ts`

**Interfaces:**
- Produces: `migrateJsonHistory(db, house: number, file: string): { hourly: number; daily: number } | null` (sync `node:fs`; returns null when the file does not exist **or** `hourly` already has rows for the house; otherwise inserts and renames the file to `${file}.migrated`).

- [ ] **Step 1: Write the failing tests** (append; import `fs`, `os`, `path`, `migrateJsonHistory`)

```ts
describe("migrateJsonHistory", () => {
  const legacy = {
    houseId: 1,
    hourly: [{ t: (T0 - H) * 1000, items: { "2589": [95, 100, 50] } }, { t: T0 * 1000, items: { "2589": [105, 110, 40], "765": [10, 12, 7] } }],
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/price-store.test.ts -t migrateJsonHistory`
Expected: FAIL, `migrateJsonHistory` is not exported.

- [ ] **Step 3: Implement `migrateJsonHistory`**

Shape of the legacy file is `HouseHistory` from `server/lib/history.ts` (`hourly[].t` ms, `items[id] = [min, p10, qty]`; `daily[]` adds `day`). One transaction; `INSERT OR IGNORE` so a half-migrated file cannot duplicate; hourly `median`/`listings` null; daily `median` null, `samples` 0. Rename with `fs.renameSync`. Call `invalidateCaches()` at the end.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/price-store.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/lib/price-store.ts tests/price-store.test.ts
git commit -m "feat(db): one-time migration of the JSON price history"
```

---

### Task 5: Wire the store and server to SQLite; delete history.ts

**Files:**
- Modify: `server/lib/store.ts`, `server/index.ts`, `tests/prices.test.ts`, `tests/make-demo-data.ts`
- Delete: `server/lib/history.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: `getDb(): DatabaseSync` from `store.ts` (throws before `initStore`); `getSnapshotPrices(house): { items: Record<string, PriceEntry>; fetchedAt: number | null }` is **not** added; use `getPrices(house)` (unchanged shape). `StatusResponse.db` filled.

- [ ] **Step 1: Update `tests/prices.test.ts`**

Delete the `describe("history", …)` block and the `history.ts` import (its cases now live in `tests/price-store.test.ts`). Keep the other describes.

- [ ] **Step 2: Rewrite `server/lib/store.ts` over the database**

Remove `histories` and the `history.ts` import. Module-level `let db: DatabaseSync | null`. `initStore()`: load state, `db = openDb(paths.db)`, then for each tracked house load its snapshot and run `migrateJsonHistory(db, id, path.join(paths.history, `${id}.json`))`, logging `[history] house ${id}: migrated ${hourly} hourly and ${daily} daily points from JSON` when it returns a result. `setTracked`: also migrate newly tracked houses. `refreshHouse`: after writing the snapshot file, `recordSnapshot(db, houseId, Math.floor(now / 1000), snap.items, { hourlyDays: config.hourlyDays, dailyDays: config.dailyDays })`. `getPrices`: `withMarket(db, houseId, snap.items, Math.floor(Date.now() / 1000))`. Remove `getHistory`; add `export function getDb()`.

- [ ] **Step 3: Update `server/index.ts`**

Replace the `history.ts` import with `legacyHistory`, `dbStats` from `price-store.ts` and `getDb` from the store. `/api/history` → `{ itemId, ...legacyHistory(getDb(), house, Number(item), nowSec) }`. `/api/status` adds `db: { ...dbStats(getDb()), hourlyDays: config.hourlyDays, dailyDays: config.dailyDays }`. After `await initStore()`: `if (config.legacyHistoryDays) console.log("[config] HISTORY_DAYS is no longer used; set HOURLY_DAYS (hourly points) and DAILY_DAYS (daily points) instead.")`.

- [ ] **Step 4: Move `tests/make-demo-data.ts` to the database**

Replace the `HouseHistory`/`addSnapshot` use with `openDb(path.join(dir, "prices.sqlite"))` + `recordSnapshot(db, houseId, Math.floor(t / 1000), aggregateAuctions(auctions), { hourlyDays: 30, dailyDays: 400 })`. Generate **30 days** of hourly snapshots (`for (let i = 30 * 24; i >= 0; i--)`), and give the synthetic drift two visible patterns so the new panels can be eyeballed: multiply the price by `0.8` when the UTC hour is 2–4 and by `0.85` on Tuesdays (`new Date(t).getUTCDay() === 2`) for reagent items, and by `1.2` on Saturdays for the products (2996, 4305, 118, 2679). Do not create the `history` folder.

- [ ] **Step 5: Delete `server/lib/history.ts`, verify**

Run: `git rm server/lib/history.ts && npm run typecheck && npm test`
Expected: typecheck clean, all tests PASS.

- [ ] **Step 6: Smoke test against demo data**

Run: `rm -rf /tmp/fc-demo && DATA_DIR=/tmp/fc-demo npx tsx tests/make-demo-data.ts && (DATA_DIR=/tmp/fc-demo BLIZZARD_CLIENT_ID=x BLIZZARD_CLIENT_SECRET=x REFRESH_MINUTES=0 PORT=8799 npx tsx server/index.ts & sleep 3; curl -s 'localhost:8799/api/status' | head -c 600; echo; curl -s 'localhost:8799/api/history?house=113&item=2589' | head -c 300; echo; curl -s 'localhost:8799/api/prices?house=113' | head -c 300; kill %1)`
Expected: status has `db.hourlyRows` 7,931 (721 snapshots × 11 items), `db.dailyRows` 341 or 352 (31 or 32 UTC days × 11); history returns `hourly` with `median`/`listings` numbers; prices items have `market` and `trend` numbers.

- [ ] **Step 7: Commit**

```bash
git add -A server tests shared
git commit -m "feat(db): store and API read and write SQLite; JSON history migrated at start; history.ts removed"
```

---

### Task 6: Pure item statistics (shared/analysis.ts)

**Files:**
- Create: `shared/analysis.ts`
- Modify: `shared/types.ts`
- Test: `tests/analysis.test.ts`

**Interfaces:**
- Produces in `shared/types.ts`: `type Verdict = "cheap" | "normal" | "expensive"`; `interface ProfileBucket { index: number; pct: number | null; samples: number; qty: number | null }`; `interface Profile { ready: boolean; days: number; needDays: number; buckets: ProfileBucket[] }`.
- Produces in `shared/analysis.ts`: constants `TYPICAL_WINDOW = 30`, `TYPICAL_MIN = 7`, `WEEKDAY_MIN_SAMPLES = 2`, `WEEKDAY_NEED_DAYS = 14`, `HOUR_NEED_DAYS = 7`; `interface TimedValue { t: number /* seconds */; value: number; qty?: number }`; `typicalPrice(dailyP10: number[]): number | null`; `percentileRank(now: number, values: number[]): number` (0–100: `(below + 0.5 × equal) / n × 100`); `verdict(now: number, dailyP10: number[]): { verdict: Verdict; rank: number; typical: number } | null`; `weekdayProfile(points: TimedValue[]): Profile` (7 buckets, index = `getUTCDay`); `hourProfile(points: TimedValue[]): Profile` (24 buckets, index = `Math.floor(t / 3600) % 24`, `days` = distinct UTC days, `qty` = mean qty or null); `turnover(points: { t: number; qty: number }[]): number | null` (Σ positive drops of qty between consecutive points ÷ span in days; null when fewer than 2 points or span < 1 h).

- [ ] **Step 1: Write the failing tests**

```ts
// tests/analysis.test.ts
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
    expect(turnover([{ t: 0, qty: 5 }, { t: 60, qty: 1 }])).toBeNull(); // span under an hour
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/analysis.test.ts`
Expected: FAIL, cannot find module `../shared/analysis.ts`.

- [ ] **Step 3: Implement the functions in `shared/analysis.ts`** with the signatures above

Profiles: `pct = mean(bucket) / mean(all) − 1` × 100, null for an empty bucket; `weekdayProfile.ready = every bucket samples ≥ 2`; `hourProfile.ready = days ≥ 7`. `verdict` returns null when `typicalPrice` is null. Export a shared `median(values: number[]): number | null` (same rule as `medianOf` in Task 2; `price-store.ts` may import it and drop its own copy).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/analysis.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/analysis.ts shared/types.ts tests/analysis.test.ts
git commit -m "feat(analysis): typical price, verdict, weekday and hour profiles, turnover"
```

---

### Task 7: Pure recipe statistics: windows, series, timing, opportunities

**Files:**
- Modify: `shared/analysis.ts`, `shared/types.ts`
- Test: `tests/analysis.test.ts`

**Interfaces:**
- Produces in `shared/types.ts`:
  - `interface TimeWindow { weekday: number | null; hour: number | null; weekdayReady: boolean; hourReady: boolean }` (UTC weekday 0–6; UTC start hour of a 3-hour window);
  - `interface SeriesPoint { t: number /* ms */; cost: Copper | null; product: Copper | null; profit: Copper | null }`;
  - `interface RecipeTiming { spellId: number; costNow: Copper | null; costTypical: Copper | null; productNow: Copper | null; productTypical: Copper | null; profitNow: Copper | null; profitTypical: Copper | null; buy: TimeWindow; sell: TimeWindow; series: SeriesPoint[] }`;
  - `interface AnalysisRequest { basis: PriceBasis; cut: number; vendor: Record<number, Copper>; knownRecipes?: number[] }` (`import type { PriceBasis } from "./profit.ts"`);
  - `interface MarketRecipeRow { spellId: number; name: string; professionId: number; productId: number | null; profitNow: Copper; profitTypical: Copper; diff: Copper; pct: number | null; known: boolean }`;
  - `interface MarketItemRow { itemId: number; now: Copper; typical: Copper; pct: number; recipes: number[]; known: boolean }` (`recipes` = up to 5 spellIds, known first; `known` = any known recipe uses/makes it);
  - `interface TimingRow { spellId: number; name: string; professionId: number; buy: TimeWindow; sell: TimeWindow; profitNow: Copper | null; profitTypical: Copper | null; known: boolean }`;
  - `interface RecipeSummary { profitNow: Copper | null; profitTypical: Copper | null; matsCheap: boolean; productHigh: boolean }`;
  - `interface MarketResponse { houseId: number; t: number | null; craftNow: MarketRecipeRow[]; buyNow: MarketItemRow[]; sellNow: MarketItemRow[]; timing: TimingRow[]; byRecipe: Record<string, RecipeSummary> }`.
- Produces in `shared/analysis.ts`:
  - `bestWindow(means: (number | null)[], width: number, mode: "low" | "high"): number | null` (start index of the best `width` adjacent buckets, wrapping; null when the array is empty or any entry is null; ties → lowest index);
  - `bestWeekday(points: TimedValue[], mode: "low" | "high"): { index: number | null; ready: boolean }` (`ready` as `weekdayProfile`; `index` null when not ready);
  - `toOpts(req: AnalysisRequest): ProfitOptions` (`{ basis, ahCutPct: cut, vendorPrices: vendor }`);
  - `recipeSeries(recipe: Recipe, buckets: { t: number /* ms */; prices: Record<string, PriceEntry> }[], opts: ProfitOptions): SeriesPoint[]` (`cost = p.cost`, `product = p.revenue`, `profit = p.profit` from `computeRecipeProfit`);
  - `recipeHourProfiles(recipe: Recipe, means: Map<number, (number | null)[]>, opts: ProfitOptions): { cost: (number | null)[]; product: (number | null)[] }` (24 entries each; cost per hour = Σ count × unit where unit follows `reagentUnitPrice`'s vendor rule applied to the hourly mean; null when any reagent has neither; product = mean × productCount × (1 − cut/100), null when the product has no mean or no productId);
  - `recipeTiming(input: { spellId: number; now: { cost: Copper | null; product: Copper | null; profit: Copper | null }; series: SeriesPoint[]; hourCost: (number | null)[]; hourProduct: (number | null)[]; hourDays: number }): RecipeTiming` (typicals = `median` of the non-null series values, needing ≥ `TYPICAL_MIN`; `buy.weekday = bestWeekday(cost series, "low")`, `sell.weekday = bestWeekday(product series, "high")`; `buy.hour = bestWindow(hourCost, 3, "low")`, `sell.hour = bestWindow(hourProduct, 3, "high")`; `hourReady = hourDays ≥ HOUR_NEED_DAYS && hour != null`);
  - `opportunities(rows: { spellId: number; profitNow: Copper | null; profitTypical: Copper | null }[]): { spellId: number; diff: Copper }[]` (filter `diff ≥ max(10000, 0.2 × typical)`, sorted by `diff` desc).

- [ ] **Step 1: Write the failing tests** (append to `tests/analysis.test.ts`)

```ts
import { bestWeekday, bestWindow, opportunities, recipeHourProfiles, recipeSeries, recipeTiming, toOpts } from "../shared/analysis.ts";
import type { PriceEntry, Recipe } from "../shared/types.ts";

const e = (p10: number): PriceEntry => ({ min: p10, p10, median: p10, quantity: 100, listings: 10, market: null, trend: null });
const potion: Recipe = { spellId: 2330, name: "Minor Healing Potion", professionId: 171, skill: 1, trivialHigh: 55, productId: 118, productCount: 1, kind: "item",
  reagents: [{ itemId: 2447, count: 1 }, { itemId: 765, count: 1 }, { itemId: 3371, count: 1 }] };
const opts = toOpts({ basis: "p10", cut: 5, vendor: {} });

describe("bestWindow / bestWeekday", () => {
  it("finds the lowest 3 adjacent hours, wrapping midnight", () => {
    const means = Array<number | null>(24).fill(100);
    means[22] = 10; means[23] = 10; means[0] = 10;
    expect(bestWindow(means, 3, "low")).toBe(22);
    means[5] = 300; means[6] = 300; means[7] = 300;
    expect(bestWindow(means, 3, "high")).toBe(5);
    expect(bestWindow([...means.slice(0, 23), null], 3, "low")).toBeNull();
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
    const s = recipeSeries(potion, [{ t: 1000, prices: full }, { t: 2000, prices: partial }], opts);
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
    const means = new Map<number, (number | null)[]>([[2447, flat(30)], [765, flat(20)], [3371, flat(50)], [118, flat(200)]]);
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
  hourCost[22] = 10; hourCost[23] = 10; hourCost[0] = 10;
  const hourProduct = Array<number | null>(24).fill(200);
  hourProduct[20] = 300; hourProduct[21] = 300; hourProduct[22] = 300;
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
    expect(out).toEqual([{ spellId: 4, diff: 15000 }, { spellId: 1, diff: 10000 }]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/analysis.test.ts`
Expected: FAIL on missing exports.

- [ ] **Step 3: Implement the functions** per the Interfaces block

`recipeHourProfiles` reuses the vendor rule from `reagentUnitPrice` by building a one-item `Record<string, PriceEntry>` per hour from the mean (`{ min: m, p10: m, median: m, quantity: 0, listings: 0, market: m, trend: null }`) and calling `reagentUnitPrice(itemId, prices, opts)`; this keeps one vendor rule in `shared/profit.ts`. The product value = `Math.round(mean × productCount × (1 − cut))` with `cut` clamped as in `computeRecipeProfit`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/analysis.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/analysis.ts shared/types.ts tests/analysis.test.ts
git commit -m "feat(analysis): recipe series, timing windows and opportunity ranking"
```

---

### Task 8: Server analysis: queries, request parsing, caching

**Files:**
- Create: `server/lib/analysis.ts`
- Test: `tests/server-analysis.test.ts`

**Interfaces:**
- Consumes: `openDb`, `recordSnapshot`, `latestSnapshotT`, `withMarket` (Tasks 1–3); `shared/analysis.ts` (Tasks 6–7).
- Produces:
  - `parseAnalysisRequest(body: unknown): AnalysisRequest | null`;
  - `itemAnalysis(db, house, item: number, now: PriceEntry | undefined, nowSec): ItemAnalysis` where `shared/types.ts` gains `interface ItemAnalysis { itemId: number; now: Copper | null; typical: Copper | null; verdict: Verdict | null; rank: number | null; weekday: Profile; hour: Profile; turnover: number | null; days: number }` (`now` = `now?.p10 ?? null`; `days` = count of daily rows in the last 30 days; `turnover` over the last 7 days of hourly points);
  - `recipeTimingFor(db, house, recipe: Recipe, req: AnalysisRequest, snapshot: Record<string, PriceEntry>, nowSec): RecipeTiming`;
  - `marketFor(db, house, recipes: Recipe[], req: AnalysisRequest, snapshot: Record<string, PriceEntry>, nowSec): MarketResponse` (cached per `(house, latestSnapshotT, stable JSON of req)`; at most 8 entries kept; cleared by `invalidateAnalysisCache()`, which `price-store.ts`'s `invalidateCaches()` must also call, or `recordSnapshot` calls both).

- [ ] **Step 1: Write the failing tests**

```ts
// tests/server-analysis.test.ts
import { describe, expect, it } from "vitest";
import { openDb } from "../server/lib/db.ts";
import { recordSnapshot } from "../server/lib/price-store.ts";
import { itemAnalysis, marketFor, parseAnalysisRequest, recipeTimingFor } from "../server/lib/analysis.ts";
import type { ItemStats, PriceEntry, Recipe } from "../shared/types.ts";

const DAY = 86400;
const NOW = Date.UTC(2026, 11, 20, 12) / 1000; // 2026-12-20T12:00Z
const R = { hourlyDays: 30, dailyDays: 400 };
const st = (p10: number, qty = 100): ItemStats => ({ min: p10, p10, median: p10, quantity: qty, listings: 5 });
const pe = (p10: number): PriceEntry => ({ ...st(p10), market: null, trend: null });
const potion: Recipe = { spellId: 2330, name: "Minor Healing Potion", professionId: 171, skill: 1, trivialHigh: 55, productId: 118, productCount: 1, kind: "item",
  reagents: [{ itemId: 2447, count: 1 }, { itemId: 765, count: 1 }, { itemId: 3371, count: 1 }] };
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
    expect(parseAnalysisRequest({ basis: "p10", cut: 5, vendor: { 2447: 10 }, knownRecipes: [2330] })).toEqual({ basis: "p10", cut: 5, vendor: { 2447: 10 }, knownRecipes: [2330] });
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/server-analysis.test.ts`
Expected: FAIL, cannot find module `../server/lib/analysis.ts`.

- [ ] **Step 3: Implement `server/lib/analysis.ts`**

Queries (each one statement, parameters bound):
- Daily buckets: `SELECT item, day, min, p10, median, qty FROM daily WHERE house=? AND day>? [AND item IN (...)] ORDER BY day` with `dayOf(nowSec − 30 × 86400)` as the bound, so the window is the 30 most recent UTC days **including today** (strictly greater, not `>=`: the seeded test spans 31 UTC days and must yield 30 buckets) → `Map<day, Record<string, PriceEntry>>` with `market: null, trend: null, listings: 0`; bucket `t = Date.parse(day + "T12:00:00Z")`. For `marketFor` load all items once (≈ 230k rows); for `recipeTimingFor` filter by the recipe's item ids. `ItemAnalysis.days` and the item's daily p10 array use the same bound.
- Hourly means: `SELECT item, (t/3600)%24 AS h, AVG(p10) AS m FROM hourly WHERE house=? AND t>=? [AND item IN (...)] GROUP BY item, h` → `Map<item, (number|null)[24]>`; `hourDays` = `SELECT COUNT(DISTINCT t/86400) FROM hourly WHERE house=? AND t>=?`; both over the last 30 days.
- Item analysis: daily p10 for the item over 30 days (ascending) → `typicalPrice`, `verdict`, `weekdayProfile`; hourly rows 30 days → `hourProfile`; hourly rows 7 days → `turnover`.

`marketFor`: `now` per recipe from `computeRecipeProfit(recipe, snapshot, toOpts(req))`; `series` from `recipeSeries` over the daily buckets; windows from `recipeHourProfiles` + `recipeTiming`; item verdicts for every item in the daily map (`verdict(snapshot[item].p10, dailyP10s)`); `craftNow` = `opportunities(...)` joined back to recipes (pct = `diff / |typical| × 100`, null when typical is 0); `buyNow` = items with verdict cheap that appear as a reagent in ≥ 1 recipe, `recipes` = spellIds using it with known ones first (max 5), sorted known-first then by `pct` ascending; `sellNow` = products with verdict expensive, sorted by `pct` descending; `timing` = one row per recipe whose `profitNow` or `profitTypical` is non-null; `byRecipe` for every recipe with `matsCheap` = any reagent verdict cheap, `productHigh` = product verdict expensive; `t = latestSnapshotT × 1000`.

`parseAnalysisRequest`: `basis ∈ {"min","p10","market"}`, `cut` finite 0–100, `vendor` plain object whose values are finite numbers ≥ 0 (keys coerced to numbers), `knownRecipes` absent or an array of integers.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/server-analysis.test.ts tests/price-store.test.ts`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/lib/analysis.ts server/lib/price-store.ts shared/types.ts tests/server-analysis.test.ts
git commit -m "feat(analysis): item analysis, recipe timing and market opportunities from SQLite, cached per snapshot"
```

---

### Task 9: API routes and client hooks

**Files:**
- Modify: `server/index.ts`, `src/lib/api.ts`, `shared/types.ts`

**Interfaces:**
- Consumes: Task 8; `getPrices`, `getDb` from the store.
- Produces routes: `GET /api/item/:id/history?house=&range=` → `interface ItemHistoryResponse { itemId: number; range: HistoryRange; points: HistoryPoint[] }` (400 on a bad range); `GET /api/item/:id/analysis?house=` → `ItemAnalysis`; `POST /api/recipe/:spellId/timing?house=` body `AnalysisRequest` → `RecipeTiming` (400 on a bad body, 404 on an unknown spell); `POST /api/market?house=` → `MarketResponse`.
- Produces in `src/lib/api.ts`: `api.itemHistory(house, id, range)`, `api.itemAnalysis(house, id)`, `api.recipeTiming(house, spellId, body)`, `api.market(house, body)`; hooks `useAnalysisRequest(): AnalysisRequest` (from `basis`, `ahCutPct`, `useVendorPrices().prices`, and `knownRecipes` = spellIds of recipes `useKnownRecipes().isKnown` accepts, only when `hasCharacter`), `useItemHistory(itemId: number | null, range: HistoryRange)`, `useItemAnalysis(itemId: number | null)`, `useRecipeTiming(spellId: number | null)`, `useMarket()`; `useRefresh` also invalidates `["item-history"]`, `["item-analysis"]`, `["timing"]`, `["market"]`. Query keys include `houseId` and, for the POST hooks, the request body.

- [ ] **Step 1: Server routes**

In `server/index.ts` keep the recipe list in memory: `let recipeList: Recipe[] = []` filled in `loadRecipesMeta` from `recipes.json` (`RecipeData.recipes`), refreshed after an import. Add the four routes above. `nowSec = Math.floor(Date.now() / 1000)`; `snapshot = getPrices(house).items`. Register `/api/item/:id/history` and `/api/item/:id/analysis` **before** `/api/item/:id`.

- [ ] **Step 2: Client**

Add the request functions and hooks to `src/lib/api.ts`. `useAnalysisRequest` memoises on its inputs; POST hooks are `enabled` only when `houseId != null` (and `spellId != null`), `staleTime: 5 × 60_000`.

- [ ] **Step 3: Verify**

Run: `npm run typecheck && npm test && npm run build`
Expected: clean.
Smoke (demo data from Task 5): start the server as in Task 5 Step 6 and run
```bash
curl -s 'localhost:8799/api/item/2589/history?house=113&range=7d' | head -c 200; echo
curl -s 'localhost:8799/api/item/2589/analysis?house=113' | head -c 400; echo
curl -s -X POST 'localhost:8799/api/market?house=113' -H 'content-type: application/json' -d '{"basis":"p10","cut":5,"vendor":{}}' | head -c 600; echo
curl -s -X POST 'localhost:8799/api/recipe/2330/timing?house=113' -H 'content-type: application/json' -d '{"basis":"avg","cut":5,"vendor":{}}'; echo
```
Expected: 168 or 169 hourly points (one per synthetic hour, inclusive bound); analysis with `weekday.ready: true`, `hour.ready: true`, a non-null `typical`; market with `byRecipe` keys and a `timing` row per fixture recipe (hour windows around 2–4 UTC for buying); the last call returns 400 with an error message.

- [ ] **Step 4: Commit**

```bash
git add server/index.ts src/lib/api.ts shared/types.ts
git commit -m "feat(api): item history and analysis, recipe timing and market endpoints with client hooks"
```

---

### Task 10: Window labels in local time

**Files:**
- Create: `shared/windows.ts`
- Test: `tests/windows.test.ts`

**Interfaces:**
- Produces: `formatWindow(w: TimeWindow, opts?: { locale?: string; timeZone?: string }): string`; `localWeekdayLabels(opts?): string[]` (7 short labels, index = UTC weekday 0–6 relabelled through the same conversion as `formatWindow` at hour 12 so the order is stable); `localHourLabel(utcHour: number, opts?): string` (`"HH:00"` in the zone).
- Rules: the label joins the weekday part and the hour part with `" · "`; the weekday part is only present when `weekdayReady`, the hour part only when `hourReady`; both missing → `"Learning"`. Hour part is `"HH:00–HH:00"` from the start hour to start + 3. When both parts are present, the local weekday is taken from the **same instant** as the local start hour (next occurrence of that UTC weekday at that UTC hour), so a shift across midnight moves the weekday too. When only the weekday is present, convert at 12:00 UTC.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/windows.test.ts
import { describe, expect, it } from "vitest";
import { formatWindow, localHourLabel } from "../shared/windows.ts";

const utc = { locale: "en-US", timeZone: "UTC" };
const ist = { locale: "en-US", timeZone: "Europe/Istanbul" };

describe("formatWindow", () => {
  it("prints weekday and 3-hour window in the given zone", () => {
    expect(formatWindow({ weekday: 2, hour: 3, weekdayReady: true, hourReady: true }, utc)).toBe("Tue · 03:00–06:00");
    expect(formatWindow({ weekday: 2, hour: 3, weekdayReady: true, hourReady: true }, ist)).toBe("Tue · 06:00–09:00");
  });
  it("moves the weekday with the hour across midnight", () => {
    expect(formatWindow({ weekday: 0, hour: 22, weekdayReady: true, hourReady: true }, ist)).toBe("Mon · 01:00–04:00");
  });
  it("drops the half that is still learning", () => {
    expect(formatWindow({ weekday: 2, hour: 3, weekdayReady: true, hourReady: false }, utc)).toBe("Tue");
    expect(formatWindow({ weekday: null, hour: 3, weekdayReady: false, hourReady: true }, utc)).toBe("03:00–06:00");
    expect(formatWindow({ weekday: null, hour: null, weekdayReady: false, hourReady: false }, utc)).toBe("Learning");
  });
  it("labels one hour", () => {
    expect(localHourLabel(22, ist)).toBe("01:00");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/windows.test.ts`
Expected: FAIL, cannot find module.

- [ ] **Step 3: Implement `shared/windows.ts`** with `Intl.DateTimeFormat` (`weekday: "short"`, `hour: "2-digit"`, `hour12: false`, `timeZone`), building the instant as `Date.UTC(2026, 0, 4 + weekday, hour)` (2026-01-04 is a Sunday). No `@/` imports (the file is compiled by both tsconfigs).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/windows.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/windows.ts tests/windows.test.ts
git commit -m "feat(analysis): local-time labels for buy and sell windows"
```

---

### Task 11: Item page, store routing, click behaviour; Prices dialog removed

**Files:**
- Create: `src/pages/item.tsx`
- Modify: `src/store/settings.ts`, `src/components/item-name.tsx`, `src/App.tsx`, `src/pages/prices.tsx`

**Interfaces:**
- Consumes: hooks from Task 9; `formatWindow`-family from Task 10 (`localWeekdayLabels`, `localHourLabel`); `Trend` from `src/pages/prices.tsx`.
- Produces in `src/store/settings.ts`: `type Page = "crafting" | "prices" | "market" | "shopping" | "character" | "settings" | "item"`; `itemPage: number | null`; `previousPage: Page` (default `"crafting"`); `openItem(id: number): void` (sets `previousPage` to the current page unless it is `"item"`, then `page: "item", itemPage: id`); `goBack(): void` (`page = previousPage`); `market: { profession: number | "all"; onlyKnown: boolean }` + `setMarket(patch)`; persist `version: 3` whose `migrate` only spreads defaults for the new fields.
- `src/components/item-name.tsx`: `onClick`: `e.stopPropagation()`; if `e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0` return (the anchor opens Wowhead); else `e.preventDefault(); openItem(id)`. `href` stays the Wowhead URL (middle-click and "copy link" keep working). Add `title="Open item page · Cmd/Ctrl-click for Wowhead"`.
- `src/App.tsx`: NAV gains `{ page: "market", label: "Market", icon: TrendingUp }` after Prices; renders `<ItemPage />` for `page === "item"` when `itemPage != null`, otherwise `<CraftingPage />`; nav highlights nothing while on the Item page.

- [ ] **Step 1: Store and ItemName**

Make the store changes and the click change above. Typecheck.

- [ ] **Step 2: Item page**

`src/pages/item.tsx` exports `ItemPage()`. Reads `itemPage` from the store, `useItems().map`, `useItemDetails(id)`, `usePrices()`, `useItemHistory(id, range)` with `range` in local `useState<HistoryRange>("7d")`, `useItemAnalysis(id)`, `useItemRecipeIndex()`, `useRecipeIndex()`, `useVendorPrices()`, `useSettings` (`basis`, `ahCutPct`, `setPage`, `setCrafting`, `goBack`). Layout per the spec, top to bottom:
1. `Button variant="ghost" size="sm"` "← Back" calling `goBack`.
2. Header: `ItemIcon size={56}`, name in quality colour (reuse the `QUALITY` rule from `item-name.tsx`, muted when quality < 0), line `className · subclassName · inventoryType` from details (skip nulls), Wowhead link `https://www.wowhead.com/forever/item=${id}` (new tab).
3. Stat tiles (same `bg-muted/40 rounded-md p-2` style as the old dialog): Lowest, 10th pct, Median, Typical (30d), Verdict (`Badge variant="success"` "Cheap" / `variant="secondary"` "Normal" / `variant="warning"` "Expensive" / muted "Learning" when null), Listings · units, Gone per day (`turnover` rounded, with `title="Upper bound: expired and cancelled auctions count too"`).
4. Chart: Recharts `ComposedChart` over `points`; `Line` p10 (`var(--color-gold)`), `Line` min (muted, dashed), `Bar` quantity on `yAxisId="qty"` (right axis, `fill="var(--muted-foreground)"`, `fillOpacity 0.25`); range toggle = `Tabs` with values from `HISTORY_RANGES` labelled 24h / 7d / 30d / 1y; tooltip formats money; nulls are skipped (`connectNulls={false}`); fewer than 2 points → "Not enough snapshots yet. History builds up with every refresh."
5. Two panels side by side (`grid md:grid-cols-2`): "By weekday" and "By hour". Each: when `profile.ready`, a `BarChart` of `pct` with labels from `localWeekdayLabels()` / `localHourLabel(i)`, bars green below 0 and orange above 0 (`Cell` fill by sign), tooltip "−12% vs average · n samples"; when not ready, only the line `Learning: ${days} of ${needDays} days`.
6. "Crafted by" and "Used in": recipe name, profession, and profit now from `computeRecipeProfit(r, prices.data.items, { basis, ahCutPct, vendorPrices }, items)` as `<Money colorize />`; each row is a button that calls `setCrafting({ search: r.name, profession: "all" })` then `setPage("crafting")`.
Empty states: no `itemPage` → nothing (App falls back); no price on this house → tiles show `—` and the verdict tile says "Not listed".

- [ ] **Step 3: Prices page**

Remove `ItemHistoryDialog`, `HistoryChart`, the `selected` state, and the now-unused imports (`Dialog*`, `Tabs*`, `Skeleton`, recharts, `useHistory`, `HistoryPoint`). Keep `Trend` exported. Row `onClick` → `openItem(id)`. Page description: "Current buyouts per unit. Click an item for its history and analysis." Remove `useHistory` and `api.history` from `src/lib/api.ts` if nothing else uses them (the server route stays).

- [ ] **Step 4: App routing**

Apply the `App.tsx` changes from the Interfaces block (the Market page component arrives in Task 13; until then render `<CraftingPage />` for `"market"` with a `// Task 13` comment, or build Task 13 first).

- [ ] **Step 5: Verify**

Run: `npm run typecheck && npm test && npm run build`, then the gate on `src/pages/item.tsx`, `src/pages/prices.tsx`, `src/components/item-name.tsx`, `src/App.tsx`.
Expected: clean; every gate line ends with `OK`.
Manual (demo data): open the Prices page, click "Linen Cloth": the Item page shows tiles, a 7d chart with bars, both profiles ready (demo has 30 days) with hour 2–4 UTC below average, "Used in" listing Bolt of Linen Cloth; Back returns to Prices; Cmd-click on a name opens Wowhead in a new tab; reload on the Item page keeps it.

- [ ] **Step 6: Commit**

```bash
git add src
git commit -m "feat(ui): Item page with history chart, typical price, verdict and weekday/hour profiles; item names open it"
```

---

### Task 12: Crafting page: "vs typical" column, badges, Timing block

**Files:**
- Modify: `src/pages/crafting.tsx`, `src/store/settings.ts`

**Interfaces:**
- Consumes: `useMarket()`, `useRecipeTiming(spellId)` (Task 9), `formatWindow` (Task 10).
- Produces: `SortKey` gains `"typical"`; `sortValue(p, "typical", summary)` = `profitNow − profitTypical` (copper, `-Infinity` when either is null).

- [ ] **Step 1: Column and badges**

In `CraftingTable`: `const market = useMarket()`; `summary = market.data?.byRecipe[spellId]`. New `SortHead k="typical"` "vs typical" after Profit: cell shows `+35%` / `−12%` (`(profitNow − profitTypical) / |profitTypical| × 100`, rounded, green when ≥ +20, red when ≤ −20, else muted; `—` when typical is null or 0). Badges next to the recipe name: `Badge variant="success"` "Mats cheap" when `summary.matsCheap`, `Badge variant="warning"` "Product high" when `summary.productHigh`. Extend `sortValue` to take the summary and handle `"typical"`.

- [ ] **Step 2: Timing block in `Breakdown`**

New component `Timing({ spellId })` rendered under the existing grid in `Breakdown`: `const timing = useRecipeTiming(spellId)`. Three lines "Materials", "Product", "Profit": `<Money now /> → <Money typical />` and the % difference (same colouring as the column); "Best time to buy: {formatWindow(buy)}" and "Best time to sell: {formatWindow(sell)}" with a muted "(learning)" suffix when either half is not ready; a sparkline: `LineChart` 120×32 without axes/grid over `series.map(p => ({ t, profit }))`, `Line dataKey="profit" dot={false} stroke="var(--color-gold)"`, `connectNulls={false}`. While loading: `Skeleton className="h-20"`; on error: muted "Timing unavailable".

- [ ] **Step 3: Verify**

Run: `npm run typecheck && npm test && npm run build`, gate on `src/pages/crafting.tsx`.
Expected: clean, gate `OK`.
Manual (demo data): the column sorts; expanding Minor Healing Potion shows the three lines, a buy window within 02:00–05:00 UTC in local time, and a sparkline.

- [ ] **Step 4: Commit**

```bash
git add src/pages/crafting.tsx src/store/settings.ts
git commit -m "feat(ui): Crafting shows profit vs typical, material/product badges and a timing block per recipe"
```

---

### Task 13: Market page

**Files:**
- Create: `src/pages/market.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `useMarket()`, `useRecipes()`, `useItems()`, `useKnownRecipes()`, `formatWindow`, store `market` filters (Task 11).

- [ ] **Step 1: Build the page**

`MarketPage()` inside `SetupGuard`. Header "Market" with the description "What is unusually profitable to craft today, what is cheap to buy, and what sells high, compared with the last 30 days on this house." Filters row: profession `Select` (same list as Crafting) and the "Only my recipes" `Switch` (disabled without a character), both stored in `market` in the store; a muted line "Compared with snapshot {timeAgo(data.t)}". Three `Card`s in a `grid lg:grid-cols-3`:
- "Craft now": rows `recipe name` (profession below), `<Money profitNow colorize />`, muted `typical <Money />`, `+pct%`; empty state "Nothing is far above its typical profit right now."
- "Buy now": `ItemName`, `<Money now />` vs typical, `pct` in green, "used in N recipes" (`recipes.length`, the first names on hover via `title`); empty state "No crafting material is cheap vs its typical price right now."
- "Sell now": `ItemName`, `<Money now />` vs typical, `pct` in orange; empty "No product is expensive vs typical right now."
Below: "Timing" `Table` with columns Recipe, Best time to buy, Best time to sell, Profit typical, Profit now; rows from `data.timing` filtered by the two filters, sorted by `profitTypical` desc, "Show more" after 100 rows like Crafting. All three cards and the table honour the filters (filter by `professionId`, and by `known` when "Only my recipes" is on). Loading: `Skeleton`s; no snapshot: the same message Prices uses.

- [ ] **Step 2: App**

Render `<MarketPage />` for `page === "market"` (replace the Task 11 placeholder).

- [ ] **Step 3: Verify**

Run: `npm run typecheck && npm test && npm run build`, gate on `src/pages/market.tsx` and `src/App.tsx`.
Expected: clean, `OK`.
Manual (demo data): Market shows Saturday product spikes in "Sell now" when the demo's current hour falls on a Saturday pattern, or at least a full Timing table with Tue buy windows; filters narrow the lists.

- [ ] **Step 4: Commit**

```bash
git add src/pages/market.tsx src/App.tsx
git commit -m "feat(ui): Market page with craft/buy/sell opportunities and a recipe timing table"
```

---

### Task 14: Settings status, docs, final verification

**Files:**
- Modify: `src/pages/settings.tsx`, `README.md`, `CLAUDE.md`

- [ ] **Step 1: Status card**

In `StatusCard`, add an `<Ok ok={s.db.hourlyRows > 0}>` line: `Price history: ${hourlyRows.toLocaleString("en-US")} hourly and ${dailyRows.toLocaleString("en-US")} daily points (${(bytes / 1_048_576).toFixed(0)} MB). Hourly points are kept ${hourlyDays} days, daily points ${dailyDays} days.`

- [ ] **Step 2: Docs**

README: replace the History bullet with the SQLite description (file, two retention variables, the one-time migration and the `.migrated` files that can be deleted); add Item page and Market page to the feature list; the file tree swaps `lib/history.ts` for `lib/db.ts`, `lib/price-store.ts`, `lib/analysis.ts`, `shared/analysis.ts`, `shared/windows.ts`. CLAUDE.md: update the env list, the Layout block, add a dated "Price history and analysis (Dec 20)" section (schema v1, thresholds, POST body, click behaviour), and mark the Node floor.

- [ ] **Step 3: Final verification**

Run: `npm run typecheck && npm test && npm run build`, then gate on every `src/**/*.tsx` touched in Tasks 11–14, then the demo-data run from Task 5 Step 6 followed by a `curl` of `/api/status` showing `db`.
Expected: all clean; status shows the `db` block.

- [ ] **Step 4: Commit**

```bash
git add src/pages/settings.tsx README.md CLAUDE.md
git commit -m "docs: SQLite price history, analysis endpoints and the new pages; Settings shows database size"
```

---

## Plan decisions the spec left to the builder (made here)

- Daily recompute: JS pass over that day's hourly rows for the snapshot's items inside the same transaction (Task 2), not SQL window functions.
- `/api/market` computes lazily on first request and caches per `(house, latest snapshot, request body)`; nothing runs after a snapshot except cache invalidation.
- Hour windows for recipes use per-item hourly **means** from one grouped query (Σ over reagents of the hourly mean), not a per-hour re-pricing of every snapshot. Weekday windows use the daily series.
- Turnover uses the last 7 days of hourly points.
- The hour window label spans start to start + 3 ("03:00–06:00") because it covers three hours; the spec's "03:00–05:00" example was read as inclusive hours.
- Basis "market" in history buckets falls back to p10 (`priceFromEntry` already does this when `market` is null).
- Back button: one `previousPage` field in the store.
