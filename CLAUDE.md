# CLAUDE.md: Forever Crafter

Handoff notes for Claude Code. This project was started in a Claude chat session (Nov 22–23, 2026) and continues here.
Read this file first; `README.md` has the user-facing setup.

## What this is

A local web app for **World of Warcraft: Forever** (Blizzard's realmless "Classic+", launched Nov 4, 2026). It tracks
auction house (AH) prices for crafting materials and shows which recipes are profitable to craft. The user checks
the app, then decides in game whether to craft. The app only **reads** public data; it doesn't automate anything in game.

Owner: Alper (Turkey; software developer and WoW player). Communicate in English unless he writes in Turkish.

## Stack and commands

- React 19 + Vite 8 + TypeScript 7, Tailwind v4, **shadcn/ui** (new-york style, `components.json` present),
  **zustand** (persisted UI state, `src/store/settings.ts`), TanStack Query, Recharts, lucide-react.
- Local API server: **Hono** on Node, run with `tsx` (no compile step). Data stored as JSON files in `data/`.
- shadcn components in `src/components/ui/` were hand-written in the standard shadcn style, because the shadcn
  registry couldn't be reached from the original sandbox. `npx shadcn add <component>` works normally from here.

```bash
npm run dev        # API (tsx watch, :8787) + Vite (:5173, proxies /api)
npm run build      # tsc -b && vite build
npm start          # production: Hono serves dist/ on :8787
npm run recipes    # import recipes/items from wago.tools (cached in data/cache/<build>/)
npm run fetch      # list AH houses; `npm run fetch -- 110` snapshots house 110
npm test           # vitest (incl. Lua addon tests under fengari)
npm run typecheck
```

`.env` holds `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, `REGION`, `RULESET_ID`, `REFRESH_MINUTES`, `HOURLY_DAYS`, `DAILY_DAYS`, `PORT`, optional `WAGO_BUILD` and `WOW_ADDONS_DIR`. (`HISTORY_DAYS` is retired; the server logs a hint if it is still set.) Node >= 22.13 (built-in `node:sqlite`).
**Never read, print or commit `.env`.**

## Layout

```
server/index.ts              Hono routes (/api/status, houses, tracked, refresh, prices, history, recipes, items,
                             recipes/import, vendor-reagents, character/professions); serves dist/ in production
server/config.ts             env + data paths
server/lib/blizzard.ts       OAuth client-credentials token + apiGet(path, "static"|"dynamic"|"profile") with retries
server/lib/store.ts          house list, tracked houses, snapshots, hourly scheduler, getPrices, getDb
server/lib/aggregate.ts      raw auctions -> per-item {min, p10, median, quantity, listings} (quantity-weighted)
server/lib/db.ts             openDb(): data/prices.sqlite, schema v1 (hourly, daily, meta), WAL
server/lib/price-store.ts    recordSnapshot (hourly rows + daily rollup + retention), migrateJsonHistory (once),
                             withMarket (market = 0.85^age-weighted avg of daily p10 over 14 days; 24h trend), itemPoints
server/lib/analysis.ts       SQL -> shared/analysis.ts: itemAnalysis, recipeTimingFor, marketFor (cached per snapshot),
                             parseAnalysisRequest for the POST bodies
server/lib/recipes-import.ts wago.tools DB2 CSV -> data/recipes.json + data/items.json + data/item-details.json
server/lib/item-details.ts   serves one item's tooltip record from item-details.json (cached in memory)
server/lib/character.ts      profile API professions -> known recipes
addon/ForeverCrafter/        WoW addon (ForeverCrafter.toc, Core.lua); Data.lua is generated. Copied into WOW_ADDONS_DIR by the server
server/lib/addon-export.ts   PricesResponse -> Data.lua (pure, tested under fengari)
server/lib/addon-sync.ts     resolve AddOns dir (WOW_ADDONS_DIR or Mac default), copy addon files, atomic Data.lua write
server/lib/addon.ts          exportAddon() after every refresh; addon status; POST /api/addon/write
tests/lua/                   fengari Lua VM helper (run.ts) + WoW API / CraftProfit stub (wow-stub.lua) for addon tests
shared/                      types.ts, profit.ts (profit math, shared by UI and tests), money.ts (g/s/c),
                             houses.ts (house id -> ruleset), spelltext.ts ($s1/$d spell description renderer)
                             icons.ts (icon name -> render.worldofwarcraft.com URL)
                             analysis.ts (pure statistics: typical, verdict, profiles, turnover, windows, recipe series,
                             timing, opportunities), windows.ts (UTC weekday/hour -> local "Tue · 03:00–06:00")
src/components/item-tooltip.tsx  Wowhead-style hover tooltip (client data + AH stats + recipe links); ItemName wraps it
src/components/item-icon.tsx     item icon <img> from Blizzard's CDN; hides itself on 404. Used by ItemName and the tooltip
src/components/chart-tooltip.tsx themed Recharts tooltip (ChartTooltipBox) + BAR_CURSOR/LINE_CURSOR; Recharts' defaults are unreadable on dark
docs/blog/                   blog post draft about the project (for Alper's blog)
src/pages/                   crafting (+ "vs typical" column, timing block), prices, item (history chart, verdict,
                             profiles, recipes), market (craft/buy/sell now + timing table), shopping, character, settings
src/lib/api.ts               fetch wrappers + react-query hooks (useVendorPrices, useKnownRecipes, ...)
tests/                       vitest + fixtures; make-demo-data.ts writes synthetic data for UI checks
data/vendor-reagents.json    starter list of vendor-sold reagent item IDs (from Classic; needs verifying)
```

Profit for one craft = `sellUnit × productCount × (1 − ahCut)` − Σ reagent cost. Each reagent uses
`min(AH price, vendor price)`. A missing price makes cost/profit `null` (shown as "+?"), never a guess. Deposits
are ignored (refunded on sale). Default AH cut is 5% (Classic); check Forever's rate.

## Data sources (research done in chat)

### Prices: Battle.net Game Data API (undocumented for Forever)
- Namespaces: `static-forever-{region}`, `dynamic-forever-{region}`, `profile-forever-{region}`. Works for us/eu/kr/tw.
- No realms. `/data/wow/ruleset/index` lists rulesets (US/EU: 1 PvP, 2 Normal, 3 RP, 15 RP-PvP).
- `/data/wow/ruleset/{id}/auctions/` lists houses. **Trailing slash required** (changed Nov 6; without it, 404).
- `/data/wow/ruleset/{id}/auctions/{houseId}` (item auctions) and `.../{houseId}/commodities`.
- **Ruleset filtering is broken**: every ruleset returns the same houses and auctions. Only the house ID matters. Never sum across rulesets.
- House IDs 110–121 and 123–125 (122 skipped), 5 each Alliance/Horde/Blackwater. Some houses have no `auctions` field (treat as optional).
- **One house per ruleset × faction.** Mapping lives in `shared/houses.ts` (Alliance/Horde/Blackwater):
  110/113/116 = PvP (community-confirmed), 111/114/117 = Normal/PvE (confirmed Nov 23 by matching in-game prices),
  112/115/118 = always empty (hidden in Settings unless tracked), 119–121 and 123–125 = RP and RP-PvP, order unknown.
  **The user's character is Alliance on Normal, so house 111 is the one that matters.**
- Busy houses: ~50–68k auctions, ~9 MB JSON. Commodities use `unit_price`.
- `/data/wow/item/{id}` is incomplete for Forever (~43% of IDs 404), so item names come from client data instead.
- Characters: `/profile/wow/character/{name}-{surname}/professions?namespace=profile-forever-{region}`. Name + surname,
  lowercase. They only appear from level 10, after logging out.
- Sources: Blizzard forum thread "WoW Forever API: what works so far (plus a TS client)"
  (us.forums.blizzard.com/en/blizzard/t/60334); github.com/mkborik-cloud/forever-prices (reference fetcher);
  forever-ah.com (free public API with a `/crafting` endpoint, useful for cross-checking numbers).

### Recipes: client DB2 tables from wago.tools
- `https://wago.tools/api/builds` lists builds; CSVs come from `https://wago.tools/db2/{Table}/csv?build={build}`.
- Tables used: SkillLine (CategoryID 11 primary / 9 secondary), SkillLineAbility, SpellReagents (`Reagent_0..7`,
  `ReagentCount_0..7`), SpellEffect (Effect 24 = create item, 53/54 = enchant), SpellName, ItemSparse.
- **Item names are incomplete in the Forever client**: its ItemSparse has ~19.5k rows while ~32k item ids exist (Item table) and
  house 111 trades ~7.6k items, 3.1k of which had no Forever name (e.g. 944 Elemental Mage Staff). Blizzard's item API and
  forever-ah.com have no names for them either. Fix (Dec 20): the importer also downloads ItemSparse from the newest
  **Classic Era** build (`wow_classic_era` on wago, ~8.5 MB, cached) and uses it only for ids Forever lacks (10.1k names).
  Ids known only to the Item table get a placeholder name `Item #263015 (Armor · Cloth)` with quality -1 (shown muted).
  Result on house 111: 7,342 named, 240 placeholders (Forever-only ids ≥ 216483), 0 unknown; reagents: 1 placeholder, 0 unknown.
- Icons: `ManifestInterfaceData` (134k rows, ~12 MB) maps `Item.IconFileDataID` -> `FileName` ("INV_Potion_95.blp"). items.json
  rows carry the lowercased name without extension as an 8th element; the UI loads
  `https://render.worldofwarcraft.com/eu/icons/{36|56}/<name>.jpg` (reachable from Turkey, Forever-only icons included).
  95% of named items have an icon; the rest are mostly internal "Monster - Item" rows.
- **Forever 1.60 SpellEffect has `EffectBasePointsF` (float) and no `EffectBasePoints`/`EffectDieSides`**. Count = round(EffectBasePointsF), min 1.
- Reference implementation: github.com/alcaras/forever-ref. Other recipe sets: ForeverTome (2,561 recipes, JSON
  snapshot), Everloot `client-recipes.json` (2,492).
- The client tables include retired or unlearnable recipes. The "Only my recipes" filter (character lookup) is the remedy.

## Current state (verified on the user's Mac, Nov 23)

- `npm install` done. `.env` exists with credentials. Recipe import ran: **build 1.60.1.71037, 2,523 recipes,
  19,400 items**. The house list loaded from the API: 15 houses (110–121, 123–125).
- User tracked houses 110, 111, 112, 119, 123 (all named "Alliance Auction House"). **Every snapshot failed.**

### Fixed in the last chat turn (not yet run by the user)
1. `store.ts`: `all.push(...house.auctions)` threw **"Maximum call stack size exceeded"** on house 110 (spreading
   ~68k auctions as arguments). Now a for-of loop. Confirmed in a test.
2. `blizzard.ts`: houses 111/112/119/123 failed with **"fetch failed"** (undici network-level error). `apiGet` now retries
   network errors 3× with backoff and reports `cause.code`. **The root cause is still unknown**: it could be
   timeouts on the ~9 MB responses, connection resets, or something about running them back to back. Investigate first.
3. `recipes-import.ts`: product counts were all 1 because the build uses `EffectBasePointsF`. Fixed, with a regression test.
   **`npm run recipes` must be re-run** (CSVs are cached, so it's fast). Expected counts after the fix: 2153×1, 94×0→1,
   47×2, 30×3, 28×5, 8×200 (ammo), etc.

### Item icons (Nov 29)
Every `ItemName` shows a 20 px icon and the tooltip header a 36 px one, from Blizzard's render CDN via `shared/icons.ts`.
The import was re-run on Nov 29 against **build 1.60.1.71139** (2,524 recipes, 19,403 items); the earlier 71037 cache is stale.

### Item names (Dec 20)
Import re-run against **build 1.60.2.71567** (2,550 recipes, 17 professions, 32,103 items incl. placeholders). The Prices page
now shows all traded items by default (`pricesReagentsOnly` false; persisted settings migrated to v2).

### In-game addon (Nov 30)
`addon/ForeverCrafter/Core.lua` registers the app's prices with the **CraftProfit** addon (installed on Alper's Mac,
v0.5.15) as price source `fc`, first in its `AUTO_ORDER`. States: connected / not-selected / api-changed /
no-craftprofit / no-data / wrong-house / stale, each with one chat line; `/fc`, `/fc basis`, badge on
`ProfessionsFrame`. Data schema v1 is house-keyed; only the preferred house is exported. Lua is tested with fengari
(`tests/addon-core.test.ts`, 22 tests). Spec: `docs/superpowers/specs/2026-11-29-ingame-addon-design.md`.
**First install needs a WoW client restart** (new addon folders are discovered only at launch). Not yet verified in game.

### Price history and analysis (Dec 20)
History moved from `data/history/<house>.json` to SQLite (`data/prices.sqlite`, `node:sqlite`, schema v1 in `meta`):
`hourly (house,item,t sec)` kept `HOURLY_DAYS`, `daily (house,item,day)` kept `DAILY_DAYS`, both `WITHOUT ROWID`. The JSON
file is imported once at start and renamed `.migrated` (migrated rows have null median/listings, daily `samples = 0`).
DB stores seconds, the API returns milliseconds. Analysis is pure in `shared/analysis.ts`; thresholds: typical = median
of the last 30 daily p10 (>= 7), cheap = rank <= 25 % and <= 0.9 x typical, expensive = rank >= 75 % and >= 1.1 x typical,
weekday profile ready at 2 samples per weekday, hour profile at 7 days (hourly queries always span the last 7 days: the
grouped mean over 30 days took ~6 s at 7,600 items), opportunity = profitNow - typical >= max(1 g, 20 %). Daily buckets and
hourly means are cached per (house, latest snapshot) in `server/lib/analysis.ts`; the market result per request body on top.
Endpoints: `GET /api/item/:id/history?house&range=24h|7d|30d|1y`, `GET /api/item/:id/analysis?house`,
`POST /api/recipe/:spellId/timing?house` and `POST /api/market?house` with body `{ basis, cut, vendor, knownRecipes? }`
(the browser's settings, so "now" and "typical" use the same `shared/profit.ts` math). A plain click on any `ItemName`
opens the Item page (`page: "item"`, `itemPage` in the store, "Back" via `previousPage`); Cmd/Ctrl/Shift-click keeps Wowhead.
Design: `docs/superpowers/specs/2026-12-20-price-history-analysis-design.md`; plan: `docs/superpowers/plans/2026-12-20-price-history-analysis.md`.

### Item tooltips (Nov 23)
Hovering an item name shows a tooltip built from client data (`data/item-details.json`, served per item by
`GET /api/item/:id`) plus the current house's AH stats and recipe cross-references. Wowhead is blocked in Turkey, so
nothing depends on it; the Wowhead link stays in the tooltip footer. **`npm run recipes` must be re-run once** after
this change: it downloads 8 more tables (Item, ItemClass, ItemSubClass, ItemXItemEffect, ItemEffect, Spell, SpellMisc,
SpellDuration; ~12 MB, cached in `data/cache/<build>/`). Spell templates with tokens the renderer doesn't know show "?".

## Next steps (priority order)

1. **Get a first snapshot working.** Restart the server, then run `npm run fetch -- 110`. If "fetch failed" persists, log
   `err.cause`, check undici timeouts (`headersTimeout`/`bodyTimeout`, or set a custom `Agent`), and try fetching
   houses one at a time with a pause in between.
2. **Re-run `npm run recipes`** and spot-check: Smelt Bronze → 2 Bronze Bar, Crafted Heavy Shot → 200.
3. ~~Work out which house is the user's.~~ Done (Nov 23): house 111, see "Data sources". The UI now labels houses by
   faction and ruleset. Still open: which of groups 119–121 / 123–125 is RP vs RP-PvP.
4. **Filter junk professions** in the importer: `Test Profession [DNT]` (id 2933), `Comprehension` (3012) and
   possibly `Survival` (142). Herbalism, Skinning and Fishing have 3 Forever-specific crafts each (Greenhouse, Camp Chair,
   Fishing Hut…); probably keep them.
5. ~~177 reagent references have no item name.~~ Resolved Dec 20 by the Classic Era fallback (1 placeholder reagent left).
6. Verify the character lookup end to end. Check whether `known_recipes[].id` equals the spell ID or is a separate
   recipe ID (matching falls back to the recipe name).
7. Verify `data/vendor-reagents.json` against Forever vendors (all 37 IDs exist in the build's items). Check the AH cut.
8. ~~`git init` + first commit.~~ Done Nov 30 (repo initialised with the existing .gitignore).
9. Nice to have: code-split the bundle (~890 kB), show a "price age" warning, export the shopping list.
11. ~~Price history + analysis.~~ Built Dec 20 (SQLite, Item page, Market page). Open: verify hour/weekday patterns against
    real data after 7 and 14 days of hourly snapshots; check the migrated 30 daily points look right on the Item page.
10. ~~In-game addon.~~ Built Nov 30 as a CraftProfit price source (see "In-game addon"). Open: verify in game
    (restart client, `/fc`, open Alchemy, compare one reagent price with the Prices page at basis p10).

## Conventions

- Money is always integer **copper** (1g = 100s = 10,000c). Use `shared/money.ts` for formatting and parsing.
- Profit math lives in `shared/profit.ts` (pure, tested). Keep UI pages thin.
- Missing data shows as missing ("—", "+?", "No price" badge), never as a guessed number.
- Blizzard's Forever API is undocumented and changes: keep parsing defensive (optional fields, link-vs-array).
- After changes: `npm run typecheck && npm test && npm run build`.
- UI checks without credentials: `DATA_DIR=/tmp/fc-demo npx tsx tests/make-demo-data.ts`, then start the server with
  `DATA_DIR=/tmp/fc-demo BLIZZARD_CLIENT_ID=x BLIZZARD_CLIENT_SECRET=x REFRESH_MINUTES=0` (synthetic prices).
