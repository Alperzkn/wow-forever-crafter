# Forever Crafter

Tracks **WoW: Forever** auction house prices and shows which crafts are profitable, so you can decide in game whether to craft.

- **Crafting**: every recipe's reagent cost (AH or vendor, whichever is cheaper) against what the product sells for after the AH cut. Sort by profit or margin, filter by profession or your known recipes, and expand a row for the breakdown.
- **Prices**: current lowest / 10th-percentile / median / market value per item and the 24 h trend. Click any item name
  anywhere in the app to open its **Item page**: a 24h / 7d / 30d / 1y chart, the typical price and a cheap / normal /
  expensive verdict, weekday and hour-of-day patterns, and the recipes that make or use it. Cmd/Ctrl-click keeps the Wowhead link.
- **Market**: what is unusually profitable to craft today, which materials are cheap and which products are dear compared
  with their 30-day typical, and a per-recipe table of the best time to buy and to sell. The Crafting page shows the same
  "vs typical" figure per recipe and a timing block in the expanded row.
- **Shopping list**: add crafts, get the total reagents to buy, with cost, revenue and profit.
- **Character**: loads your professions from Blizzard's API, so you can show only the recipes you know.
- **Settings**: track auction houses, import recipe data, AH cut, price basis, and vendor reagents.

Stack: React 19 + Vite, Tailwind v4 + shadcn/ui, zustand (persisted UI state), TanStack Query, Recharts. The local server uses Hono on Node.

## Setup

```bash
cd ~/Documents/dev/wow-forever-crafter
npm install
cp .env.example .env      # then fill in BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET and REGION
npm run recipes           # one-off: download Forever client tables from wago.tools and build recipes.json
npm run dev               # API on :8787, UI on http://localhost:5173
```

Get API credentials at <https://develop.battle.net/access/clients>. Create a client; the redirect URL doesn't matter, since client credentials are used.

Then in the app:

1. **Settings → Auction houses → Reload list**, tick the house your character uses, and click **Snapshot now**.
2. Optionally load your character on the **Character** page (name + surname, level 10+, logged out at least once).
3. Open **Crafting**.

Production-style run (one process, serves the built UI):

```bash
npm run build
npm start                 # http://localhost:8787
```

Prices are snapshotted every `REFRESH_MINUTES` (default 60) while the server runs. Blizzard updates auction data about hourly.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | API (watch mode) + Vite dev server |
| `npm run recipes` | Import recipes + items from wago.tools (newest Forever build, or `WAGO_BUILD`) |
| `npm run fetch` | List auction houses from the API (`npm run fetch -- 113` snapshots house 113) |
| `npm test` | Unit tests (importer, aggregation, price store, analysis, profit math, addon Lua) |
| `npm run typecheck` | TypeScript check for UI and server |

## How it works

### Prices: Battle.net Game Data API

WoW: Forever is undocumented. This app uses what the community has mapped since launch (Nov 2026):

- Namespaces `dynamic-forever-{region}` (auctions), `static-forever-{region}`, `profile-forever-{region}`
- No realms. Rulesets replace them: `/data/wow/ruleset/{id}/auctions/` (**trailing slash required**) lists the auction houses
- `/data/wow/ruleset/{id}/auctions/{houseId}` (item auctions) and `/…/{houseId}/commodities`
- The ruleset in the path is currently ignored; the **house id** decides the market. Don't add up the same house across rulesets.

Each snapshot is reduced to per-item **min**, quantity-weighted **10th percentile**, **median**, **quantity** and **listings**. Bid-only auctions are skipped.

- **History**: every snapshot's per-item stats go into SQLite (`data/prices.sqlite`, Node's built-in `node:sqlite`, so
  Node 22.13 or newer). Hourly points are kept `HOURLY_DAYS` (default 30) and daily roll-ups `DAILY_DAYS` (default 400).
  On the first start after upgrading, the old `data/history/<house>.json` files are imported once and renamed to
  `.json.migrated`; delete them when you are happy with the result.
- **Market value**: recency-weighted average of the daily 10th percentile over the last 14 days.
- **Analysis**: "typical" is the median of the last 30 daily 10th-percentile prices (needs 7 days). An item is *cheap* when
  today's price ranks in the bottom quarter of those 30 days and is at least 10 % under typical, *expensive* in the top
  quarter and at least 10 % over. Weekday patterns need 2 samples per weekday (14 days), hour-of-day patterns 7 days of
  hourly points; until then the panels say "Learning". Buy/sell windows are the cheapest (dearest) weekday and the
  cheapest (dearest) 3 adjacent hours, shown in your local time.

Snapshots, state and recipe data are JSON under `data/`; the price history is the SQLite file next to them (all git-ignored).

Because the API is undocumented it can change without notice. If snapshots start failing, check the error on the Settings page; the endpoint paths are all in `server/lib/store.ts`.

### Recipes: client DB2 tables from wago.tools

`npm run recipes` downloads these CSVs for the newest Forever build and caches them in `data/cache/<build>/`:

| Table | Used for |
| --- | --- |
| `SkillLine` | Professions (category 11 primary, 9 secondary) |
| `SkillLineAbility` | Which spell belongs to which profession, skill to learn, grey skill |
| `SpellReagents` | Reagents and counts |
| `SpellEffect` | Created item (effect 24) and count, or enchant (effect 53/54) |
| `SpellName` | Recipe names |
| `ItemSparse` | Item names, quality, vendor buy/sell prices |

The client files may contain old recipes that can't be learned on live servers. Loading your character and using **Only my recipes** avoids them.

### Vendor reagents

The client data doesn't say which NPCs sell what, so the app keeps a list of vendor reagents (`data/vendor-reagents.json`). The starter list is thread, vials, flux, dyes and spices from Classic, so **check it against Forever's vendors**. You can add, remove or re-price items under Settings; your changes are saved in the browser.


## In-game addon (CraftProfit price source)

If you use the **CraftProfit** addon in WoW Forever, Forever Crafter can feed it hourly Blizzard API prices so you
never have to scan the Auction House. The server writes `ForeverCrafter/Data.lua` (the preferred house's prices) and
the addon's own files into your AddOns folder after every snapshot. The addon registers itself with CraftProfit as
price source `fc` and puts itself first in CraftProfit's automatic order, so the profession window shows profits from
API prices as soon as you open it.

1. Set `WOW_ADDONS_DIR` in `.env` if the server does not find the Mac default folder
   (`/Applications/World of Warcraft/_forever_/Interface/AddOns`). Settings → "In-game addon" shows where it writes.
2. **First time only: restart the WoW client.** The game only discovers new addon folders at launch. Enable
   "Forever Crafter" in the AddOns list at character select. From then on `/reload` picks up new prices.
3. At login you get one chat line, for example
   `Forever Crafter: 6,412 prices for Alliance · Normal (house 111), 23 min old. CraftProfit source: Forever Crafter.`
4. Open a profession. A badge in the window's title bar reads `Forever Crafter · 23 min`: green when connected,
   orange when the data is stale (older than 3× your refresh interval), for the wrong faction/ruleset, or when
   CraftProfit is set to another source; red when there is no data or CraftProfit changed its API. Hover it for details.

Commands: `/fc` (status), `/fc basis min|p10|market` (price used for costs and sales; default p10, like the web app),
`/fc help`. To force the source in CraftProfit: `/cf source fc`.

First-run checklist: after `/reload`, `/fc` should name house 111 and "CraftProfit source: Forever Crafter"; open Alchemy
and compare one reagent's price with the Prices page at basis p10; then `/fc basis min`, `/reload`, `/fc` should still
say "Basis: min" (WoW Forever has been seen to load saved settings late; the addon works around it, but check once).

The game reads addon files only at login and `/reload`, so prices in game are at most one refresh interval old plus
the time since your last reload. The server must be running for the file to update.

## Project layout

```
server/            Hono API, Blizzard client, snapshot store, recipe importer
  lib/aggregate.ts   auctions → per-item stats
  lib/db.ts          SQLite schema (data/prices.sqlite)
  lib/price-store.ts snapshot writes, daily roll-up, JSON migration, market value, trend, item points
  lib/analysis.ts    item analysis, recipe timing and market opportunities (SQL → shared/analysis.ts)
  lib/store.ts       houses, tracked houses, snapshots, scheduler
  lib/recipes-import.ts
shared/            types, profit math, analysis statistics, window labels, money formatting (used by server, UI and tests)
src/               React app (pages/, components/ui = shadcn components, store/ = zustand)
tests/             vitest tests + fixture tables; make-demo-data.ts writes synthetic data for UI checks
```

To check the UI without credentials, run `DATA_DIR=/tmp/fc-demo npx tsx tests/make-demo-data.ts`. Then start the server with `DATA_DIR=/tmp/fc-demo BLIZZARD_CLIENT_ID=x BLIZZARD_CLIENT_SECRET=x REFRESH_MINUTES=0`. The prices it shows are synthetic.

## Notes

- Only reads public data. Crafting decisions stay with you in game.
- Credit for data: Blizzard Battle.net API, wago.tools.
