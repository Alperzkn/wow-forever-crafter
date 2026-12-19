# Price history in SQLite and market analysis

Date: 2026-12-20. Status: draft for Alper's approval.

## Intent

Alper's way of making gold: buy materials when they are cheap, craft, sell the product when it is dear. He wants the
app to (1) keep a long price history for every item on his house, (2) open a rich history view from any item
anywhere, and (3) analyse the history for him: is this cheap or expensive right now, which days and which hours are
good to buy materials and to sell products, and which recipes are unusually profitable today.

Today the server already snapshots every item on house 111 (~7,600) hourly, but keeps only 72 hours of hourly points
and 30 daily points in one 16 MB JSON file that is rewritten every hour. The Prices page has a small history dialog.
Alper chose SQLite for storage and wants hour-of-day patterns, which the JSON file cannot hold.

## Goals

- Hourly points for every item for at least 30 days and daily points for at least a year, in SQLite, with the existing
  JSON history migrated once so nothing already recorded is lost.
- An **Item page** reachable by clicking any item name in the app: current stats, a chart with 24h / 7d / 30d / 1y
  ranges, "typical" price and a cheap / normal / expensive verdict, weekday and hour-of-day profiles, recipes that
  make or use it.
- **Recipe timing** on the Crafting page: profit now vs typical, materials now vs typical, product now vs typical,
  best buy window and best sell window.
- A **Market page** that lists today's opportunities: recipes whose profit is well above their typical, materials
  that are cheap now, products that are dear now, and a timing table per recipe.
- Everything keeps working with one hour of data (shows "learning" instead of patterns) and improves as data accrues.

## Non-goals

- No forecasting or machine learning. Everything is descriptive statistics over the recorded history, explained.
- No cross-house comparisons or arbitrage (only the selected house).
- No automation in game. No change to the in-game addon's data file (it keeps reading the current snapshot).
- No per-listing storage (the API gives per-item aggregates; we keep those).

## Anti-goals

- Never show a pattern the data cannot support. Weekday profiles need at least 2 samples per weekday (14 days);
  hour-of-day profiles need at least 7 days of hourly points. Below that the UI says "Learning: n of 14 days" and
  shows nothing else in that panel.
- Never guess a missing price. An item with no snapshot row today shows "—" and is excluded from rankings.
- Never block a price refresh on analysis. Writes are one transaction per snapshot; analysis runs on read and is cached
  per snapshot.
- Never silently lose history. Migration keeps the JSON files renamed to `.migrated` until Alper deletes them.

## Constraints

- Node 22.13 with the built-in `node:sqlite` (`DatabaseSync`, synchronous, prints one ExperimentalWarning at start).
  `@types/node` 26 has its types. No native module to build; the file is `data/prices.sqlite` (WAL mode).
- Volume: ~7,600 items × 24 × 30 days ≈ 5.5 M hourly rows (~200 MB with indexes); daily rows ≈ 7,600 × 365 ≈ 2.8 M
  per year (~80 MB). Retention: `HOURLY_DAYS` (default 30) and `HISTORY_DAYS` (default raised from 30 to 400).
- Money stays integer copper. The database stores unix **seconds** UTC; the existing JSON history and the current
  `HistoryPoint.t` are **milliseconds**, so migration divides by 1000 and the API multiplies back (the UI keeps `new
  Date(p.t)`). Daily points keep their noon-UTC anchor so the market value ages days exactly as before. Hour-of-day is
  bucketed in UTC on the server and relabelled to the browser's local time in the UI.
- Migrated rows have no `median` or `listings` (the JSON kept `[min, p10, qty]`): those columns are nullable and
  `HistoryPoint.median` / `listings` become `number | null`; charts skip nulls rather than drawing zeros.
- Retention uses two **new** variables, `HOURLY_DAYS` (default 30) and `DAILY_DAYS` (default 400). The old
  `HISTORY_DAYS` is ignored (one startup log line says so), because a stale `HISTORY_DAYS=30` in `.env` would otherwise
  silently prune the daily history the 1y range depends on. `package.json` `engines.node` becomes `>=22.13`.
- **Profit "now" and "typical" use the same inputs.** The user's price basis, vendor price edits and known recipes live
  only in the browser (zustand). So the analysis endpoints are `POST`s whose body carries `{ basis, cut, vendor:
  Record<itemId, copper>, knownRecipes?: number[] }`, and the server computes both "now" and the history series with
  `shared/profit.ts`, the same function the Crafting page uses. The Crafting page's "vs typical" column reads the
  Market response, so the two never disagree.
- Reads that touch all items (`/api/prices` market value and trend) must stay fast: one grouped query per snapshot,
  cached until the next write.
- Tests: SQLite in `:memory:`; analysis functions pure over arrays; no browser automation available, so UI is checked by
  typecheck, build, the design gate and manual use.
- Pages are switched by `page` in the zustand store (no router). The Item page follows that pattern.

## Approaches considered

1. **Keep JSON, add files per day.** Hourly points in one JSON file per house per day. Simple, but every analysis scans
   dozens of files and the market-value pass over 7,600 items would read 14 files per request. Rejected.
2. **SQLite via `node:sqlite` (chosen).** One file, indexed, queries for everything, no native build. Synchronous API
   is fine for a local single-user server. Alper picked this.
3. **better-sqlite3 or DuckDB.** Faster analytics but a native dependency to compile on his Mac and nothing we need
   that `node:sqlite` lacks at this scale. Rejected.

## Design

### Storage (`server/lib/db.ts`, `server/lib/price-store.ts`)

Schema (version 1, in `meta`):

```sql
CREATE TABLE hourly (house INTEGER, item INTEGER, t INTEGER,          -- unix seconds of the snapshot
  min INTEGER, p10 INTEGER, median INTEGER, qty INTEGER, listings INTEGER,
  PRIMARY KEY (house, item, t)) WITHOUT ROWID;
CREATE INDEX hourly_house_t ON hourly (house, t);
CREATE TABLE daily (house INTEGER, item INTEGER, day TEXT,            -- 'YYYY-MM-DD' UTC
  min INTEGER, p10 INTEGER, median INTEGER, qty INTEGER, samples INTEGER,
  PRIMARY KEY (house, item, day)) WITHOUT ROWID;
CREATE INDEX daily_house_day ON daily (house, day);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
```

- `recordSnapshot(house, t, items)`: one transaction: insert hourly rows; recompute the daily row of that UTC day for
  every item in the snapshot (`min = MIN(min)`, `p10 = median of hourly p10`, `median = median of hourly median`,
  `qty = AVG(qty)`, `samples = COUNT`); delete hourly older than `HOURLY_DAYS` and daily older than `HISTORY_DAYS`.
- `migrateJsonHistory(house)`: when `data/history/<house>.json` exists and `hourly` has no rows for that house, insert
  its hourly and daily points (daily `samples` = 0 marks migrated rows), then rename the file to `<house>.json.migrated`.
  Runs at server start for every tracked house. Logged.
- Replaces `history.ts`: `marketValue`, `trend24h`, `withMarket`, `itemHistory` become queries with the same results
  (market = 0.85^age-weighted average of daily p10 over 14 days; trend = p10 vs the hourly point closest to 24 h ago,
  at least 18 h old). `withMarket` for all items is one query, cached per `(house, latest t)`.

### Analysis (`shared/analysis.ts` pure + `server/lib/analysis.ts` queries)

All functions take arrays of points and return plain objects; the server fills the arrays from SQL.

- `typicalPrice(dailyP10[])`: median of the last 30 daily p10 values (needs ≥ 7, else null).
- `verdict(now, dailyP10[])`: percentile rank of `now` among the last 30 daily p10; **cheap** when rank ≤ 25 % and
  `now ≤ 0.9 × typical`; **expensive** when rank ≥ 75 % and `now ≥ 1.1 × typical`; else **normal**; null while learning.
- `weekdayProfile(daily[])`: for each weekday, mean p10 ÷ overall mean − 1 (as %), with sample counts; `ready` when every
  weekday has ≥ 2 samples.
- `hourProfile(hourly[])`: for each UTC hour, mean p10 ÷ overall mean − 1 and mean qty; `ready` when ≥ 7 days of points.
- `turnover(hourly[])`: sum of positive quantity drops between consecutive points ÷ days covered = "units gone per day"
  (upper bound: expired and cancelled auctions count too; the UI says so).
- `recipeSeries(recipe, pricesAt)`: per time bucket, materials cost (Σ count × min(p10, vendor)), product value
  (p10 × productCount × (1 − cut)) and profit; `pricesAt` is a lookup the server builds from hourly (7d) or daily
  (30d) rows of all the recipe's items in one query. Missing price in a bucket → that bucket is null.
- `recipeTiming(series)`: now vs typical for cost, product and profit (typical = 30-day median of the daily series);
  best buy window = the weekday with the lowest mean cost (from the daily series) **and, separately,** the 3 adjacent
  UTC hours with the lowest mean cost (from the hourly series); best sell window likewise for product value. The two
  marginals are combined into one label ("Tue · 03:00–05:00"); a joint weekday × hour grid is **not** used (≈ 4
  samples per cell over 30 days is noise). Each half carries its own `ready` flag per the rules above.
- `opportunities(recipes, timing)`: recipes with `profitNow − profitTypical ≥ max(1 g, 20 % of typical)`, sorted by the
  difference; materials with verdict cheap used by ≥ 1 recipe (known recipes first when a character is set); products
  with verdict expensive.

### API

- `GET /api/item/:id/history?house=111&range=24h|7d|30d|1y` → `{ points: HistoryPoint[] }` (hourly for 24h/7d, daily
  for 30d/1y; `HistoryPoint` gains `median` and `listings`).
- `GET /api/item/:id/analysis?house=111` → `{ now, typical, verdict, rank, weekday, hour, turnover, learning }`.
- `POST /api/recipe/:spellId/timing?house=111` body `{ basis, cut, vendor, knownRecipes? }` → recipe timing plus
  the 30-day daily profit series.
- `POST /api/market?house=111` same body → opportunities (all three lists), the timing table rows, and per recipe
  `{ profitNow, profitTypical }` for the Crafting column; cached per `(house, latest t, body hash)`; computed for the
  whole recipe set in one pass (≈ 2,500 recipes × 30 days: under a second).
- `/api/prices` and `/api/history` keep their shapes (the latter now served from SQLite); the old history dialog is
  removed from the Prices page in favour of the Item page.

### UI

- **Item page** (`page: "item"`, `itemPage: number | null` in the store; a plain click on any `ItemName` opens it;
  **Cmd/Ctrl-click or Shift-click still opens Wowhead** in a new tab, and the Wowhead link stays in the tooltip footer and
  the Item page header. A "← Back" button returns to the previous page, remembered in the store. If the store holds
  `page: "item"` with no `itemPage` after a reload, the app shows the Crafting page.) Layout, top to bottom:
  header (icon 56 px, name in quality colour, class · subclass · slot, Wowhead link); a row of stat tiles: Lowest, 10th
  pct, Median, Typical (30d), Verdict badge (cheap green / normal / expensive orange), Listings · units, Gone per day;
  the chart: Recharts `ComposedChart`, lines p10 and min, bars quantity on a second axis, range toggles 24h / 7d / 30d /
  1y, tooltip with money formatting; two profile panels side by side: "By weekday" (7 bars, % vs average, local
  weekday labels) and "By hour" (24 bars, local hours), each with a "Learning: n of 14 days" state; "Crafted by" and
  "Used in" lists with profit now, linking to the Crafting page filtered to that recipe.
- **Crafting page**: new sortable column "vs typical" (profit now − typical, as % with sign, "—" while learning);
  row badges "Mats cheap" / "Product high" when the recipe's verdicts say so; the expanded row gains a Timing block:
  three lines (Materials, Product, Profit: now → typical, % difference), "Best time to buy: Tue · 03:00–05:00", "Best
  time to sell: Sat · 20:00–22:00" (windows = the best 3 adjacent hours; learning state), and a 30-day profit sparkline.
- **Market page** (new nav entry, icon TrendingUp): three cards, "Craft now" (recipes, with profit now, typical, +%),
  "Buy now" (materials cheap vs typical, with the recipes that use them), "Sell now" (products dear vs typical); a
  "Timing" table: recipe, best buy window, best sell window, profit typical; filters: "Only my recipes" when a
  character is set, profession select; the house switcher applies as everywhere.
- Settings: Status card shows SQLite size and row counts; a note that history older than `HOURLY_DAYS` keeps daily
  points only.

### Migration and rollout

1. First server start after the change creates `data/prices.sqlite`, migrates each tracked house's JSON history,
   renames the JSON files. The current snapshot files stay as they are (they feed `/api/prices` and the addon).
2. Hour profiles become ready after 7 days of hourly points; weekday profiles after 14 days. The existing 30 daily
   points make "typical" and verdicts available immediately.

### What is left to the builder

- Exact SQL for the per-snapshot daily recompute (window functions vs two passes), and the median helper.
- Whether `/api/market` computes lazily on first request or eagerly after each snapshot (recommended: lazily, cached).
- Chart colours and the sparkline implementation (Recharts `LineChart` without axes is fine).
- Loading and empty states copy, following the existing "—" / "Not enough snapshots yet" conventions.
- How the Back button remembers the previous page (one field in the store is enough).

## Reviewer round (2026-12-20)

A fresh reviewer read this document against the code. Settled here: analysis endpoints are POSTs carrying the browser's
basis, vendor prices and known recipes, and the server computes "now" with `shared/profit.ts` (so the Crafting table
and the Market page agree); seconds in the database, milliseconds on the API; nullable `median`/`listings` for migrated
rows; new `HOURLY_DAYS` / `DAILY_DAYS` variables instead of reusing `HISTORY_DAYS`; buy/sell windows from two marginals,
not a joint grid; `engines.node >= 22.13`. Builder notes it raised and may decide alone: several snapshots in one hour
(manual refreshes) are all kept as hourly rows; `fetch-once.ts` writes to the database too; `tests/prices.test.ts` and
`tests/make-demo-data.ts` move off `history.ts`.
