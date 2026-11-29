# In-game addon: Forever Crafter as a CraftProfit price source

Date: 2026-11-29. Status: draft for Alper's approval.

## Intent

Alper wants the app's benefit in game: open a profession window and see which recipes are profitable, without
checking a web page and without scanning the Auction House by hand. He already runs **CraftProfit 0.5.15**
(installed in `_forever_/Interface/AddOns/CraftProfit`), which draws cost, sale price and net profit on every
recipe row and in a profit panel, but it only knows prices from in-game scans (its own, Auctionator's or TSM's).
Forever Crafter already has hourly prices for his house (111, Alliance · Normal) from Blizzard's API, with a
14-day market value. The addon connects the two: our prices become a CraftProfit price source.

## Goals

- In game, CraftProfit uses Forever Crafter's prices with no scan and no manual steps beyond `/reload` (or
  logging in) after the server has written new data.
- Alper can see at a glance that it is working: which house the prices are for, how old they are, and whether
  CraftProfit is actually reading them.
- When CraftProfit changes in a way that breaks the connection, the addon says so in plain words instead of
  silently falling back.
- Zero-step install: the server puts the addon and its data into the AddOns folder; nothing to copy by hand.

## Non-goals

- No own profit UI, tooltip lines or shopping list in game. CraftProfit's UI is the UI. (Option 2 and 3 from the
  conversation, rejected for now.)
- No live updates while in game. WoW reads addon files only at login and `/reload`; nothing can change that.
- No support for other users' setups beyond "run the Forever Crafter server and CraftProfit". Other price
  consumers (TSM's AppHelper format, Auctionator's database) are out of scope.
- No reverse flow (exporting learned recipes or inventory from the game to the web app). Noted as a later idea.

## Anti-goals

- Never show a guessed price. An item missing from the snapshot returns `nil` to CraftProfit, which shows `—`.
- Never let a stale or wrong-house data file look fresh. Age and house are always visible in `/fc` and the badge,
  and a mismatch between the character's faction/ruleset and the data file is a visible warning.
- Never break CraftProfit. Every call into it is wrapped in `pcall`; if our source cannot register, CraftProfit
  keeps working with its own sources and we print one line saying why.

## Constraints

- WoW Forever client, `## Interface: 16001`, modern retail-style API (`C_TradeSkillUI`, `ProfessionsFrame`,
  `C_AddOns.GetAddOnMetadata`, `C_GameRules.IsGameRuleActive`). Lua 5.1 flavour, no `io`, no network.
- AddOns folder on this Mac: `/Applications/World of Warcraft/_forever_/Interface/AddOns`. The server writes there
  only when configured (see "Server side"); it must never touch other addons' folders.
- CraftProfit's price-source contract (from its `PriceSources.lua` header, version 0.5.15):
  `Sources:Register({ key, name, description, IsAvailable(), HasData(), GetCostPrice(itemID), GetSalePrice(itemID),
  GetAge(itemID), GetSoldPerDay(itemID), Init() })`. Prices are copper per unit; return `nil` when unknown.
  Exposed as `_G.CraftProfit` (`CraftProfit.Sources`). Sources are picked by `CraftProfit.Sources:Resolve()`:
  the `source` setting when not `auto`, else the first key in `Sources.AUTO_ORDER` (`auctionator`, `tsm`,
  `craftprofit`) that is available and has data.
- Money is integer copper in both systems. Our `p10`, `min`, `median`, `market` are already copper per unit.
- Data file size: ~19k items would be ~1 MB of Lua; only items present in the snapshot are written (busy house
  ≈ 5–8k items, a few hundred kB). Loads in well under a second.

## Approaches considered

1. **Price source for CraftProfit (chosen).** ~150 lines of Lua plus a server-side writer. All UI is CraftProfit's.
   Trade-off: depends on CraftProfit's internal registry (mitigated below).
2. Price source **plus our own tooltip lines** on every item. More Lua, duplicates CraftProfit's tooltip block.
   Deferred; can be added later without changing the data file.
3. **Standalone addon** with its own profession overlay. Thousands of lines, duplicates what is installed.
   Rejected unless CraftProfit stops being maintained.

Alper picked 1 and asked for three things: monitoring of the CraftProfit-dependency risk, a short source key
(`fc`), and a visible in-game indicator that it works.

## Design

### Server side (Node, Hono)

- New env var `WOW_ADDONS_DIR`. When unset, the server tries the macOS default
  `/Applications/World of Warcraft/_forever_/Interface/AddOns` and uses it only if that directory exists.
  When neither applies, the addon export is off and `/api/status` says so. (Never read `.env`; add the key to
  `.env.example` and README.)
- After every successful snapshot of the **preferred house** (`preferredHouse(tracked)` from `shared/houses.ts`,
  i.e. the Normal/PvE house when tracked, 111 for Alper), the server writes
  `<WOW_ADDONS_DIR>/ForeverCrafter/Data.lua`. Version 1 exports only that house, but the schema is keyed by house
  so more houses (a Horde or PvP alt) can be added later without a schema bump: the addon picks the house that
  matches the character and falls back to `preferred`.
- On server start and before each export, the server also copies the addon's static files from the repo
  (`addon/ForeverCrafter/ForeverCrafter.toc`, `Core.lua`) into the same folder when they differ, so updating the
  repo updates the addon. Files are written atomically (write to a temp name in the same folder, then rename).
- `Data.lua` shape (one global, plain Lua, no functions):
  ```lua
  ForeverCrafterData = {
    version = 1,
    writtenAt = 1764450120,                            -- unix seconds
    refreshMinutes = 60,                               -- the server's REFRESH_MINUTES, for the stale rule
    region = "eu", build = "1.60.1.71139",
    preferred = 111,
    houses = {
      [111] = {
        name = "Alliance Auction House",
        faction = "Alliance", ruleset = "Normal",      -- ruleset: "Normal", "PvP", "RP", "RP-PvP" or nil (unknown)
        fetchedAt = 1764450000,                        -- unix seconds of the snapshot
        -- itemID -> { min, p10, median, market, quantity, listings }; market is 0 when unknown
        prices = {
          [2589] = { 1200, 1250, 1400, 1320, 843, 37 },
          ...
        },
      },
    },
  }
  ```
  Values are copper integers. `market` is `0` when `null` (the addon treats 0 as nil). Keys sorted for stable diffs.
- `/api/status` gains `addon: { enabled, dir, lastWrittenAt, houseId, error } | null`; the Settings page shows one
  line under the houses card: "In-game addon: writing house 111 to …/AddOns/ForeverCrafter, last 12:05" or the
  reason it is off. `POST /api/addon/write` forces a write (used by a "Write now" button in Settings).
- Export math: `getPrices(houseId)` already yields `PriceEntry` with `market`; the exporter serializes it.
  Pure function `renderDataLua(prices: PricesResponse, meta): string` in `server/lib/addon-export.ts`, unit-tested
  (escaping of `houseName`, integer formatting, `null` → 0, empty snapshot → empty table).

### Addon (`addon/ForeverCrafter/`, copied into AddOns)

- `ForeverCrafter.toc`: `## Interface: 16001`, `## Title: Forever Crafter`, `## Notes: Auction prices from the
  Forever Crafter app as a CraftProfit price source`, `## OptionalDeps: CraftProfit`,
  `## LoadWith`/`## Dependencies: CraftProfit` is **not** used (the addon must still load and report when
  CraftProfit is missing). Load order: `Data.lua` then `Core.lua`. `## SavedVariables: ForeverCrafterDB` for
  the user's settings (`basis`).
- `Core.lua`:
  - On `ADDON_LOADED` for itself: validate `ForeverCrafterData` (table, `version == 1`, `prices` table). Missing or
    invalid → state `no-data`.
  - Register with CraftProfit if `_G.CraftProfit and CraftProfit.Sources and type(CraftProfit.Sources.Register)
    == "function"`:
    ```lua
    CraftProfit.Sources:Register({
      key = "fc", name = "Forever Crafter",
      description = "Hourly Blizzard API prices from the Forever Crafter app",
      IsAvailable = function() return FC.state ~= "no-data" end,
      HasData = function() return FC.count > 0 end,
      GetCostPrice = function(_, id) return FC:Price(id, FC.db.basis) end,
      GetSalePrice = function(_, id) return FC:Price(id, FC.db.basis) end,
      GetAge = function() return time() - FC.data.fetchedAt end,
      GetSoldPerDay = function() return nil end,
    })
    ```
    then `table.insert(CraftProfit.Sources.AUTO_ORDER, 1, "fc")` so `auto` prefers us when we have data and falls
    back to Auctionator/TSM/own scan when the data file is missing. `/cf source fc` still works to force it.
  - Price basis: `basis` ∈ `min | p10 | market`, default `p10` (matches the web app's default). `/fc basis <x>`
    changes it and calls `CraftProfit:Fire("PRICES_UPDATED", "fc")` when present (CraftProfit's calculator and
    profession UI both listen to that event; `Calc:Invalidate()` alone would not redraw the rows). `market == 0` falls back to `p10`.
  - **Monitoring the CraftProfit dependency** (Alper's request): after registration, check
    `CraftProfit.Sources:Get("fc")` returns our table; at `PLAYER_LOGIN` check `CraftProfit.Sources:Resolve()`.
    Record `CraftProfit.version` (via `C_AddOns.GetAddOnMetadata("CraftProfit", "Version")`) and the version this
    addon was tested with (`0.5.15`, a constant). States and the one-line chat message for each:
    - `connected`: "Forever Crafter: 6,412 prices for Alliance · Normal (house 111), 23 min old. CraftProfit source: Forever Crafter."
    - `not-selected`: CraftProfit resolves another source (user forced one): "… CraftProfit is using Auctionator; type /cf source fc to switch."
    - `api-changed`: CraftProfit present but `Sources`/`Register`/`Resolve` missing or registration failed:
      "Forever Crafter: CraftProfit 0.6.0 changed its price-source API; prices are not connected. Tested with 0.5.15."
    - `no-craftprofit`: "Forever Crafter: CraftProfit is not installed; nothing to show prices in."
    - `no-data`: "Forever Crafter: no price data. Is the app's server running and WOW_ADDONS_DIR set? Then /reload."
    - `wrong-house`: no exported house matches the character. Faction from `UnitFactionGroup("player")`; ruleset
      via `C_GameRules.IsGameRuleActive(Enum.GameRule.PvPRuleset / RPRuleset / HardcoreRuleset)` with the same
      logic as CraftProfit's `GetRuleset`, mapped to the file's spelling ("RPPvP" → "RP-PvP"; "Hardcore" never
      matches). A house with `ruleset = nil` matches on faction alone. When nothing matches, the `preferred` house
      is used anyway (the user may want it) and the badge is orange: "… data is for Alliance · Normal but this
      character is Horde · PvP."
    - `stale`: age > 3 × `refreshMinutes` (3 h at the default 60): badge orange, message appends "(stale)".
      Rationale: Blizzard's AH data is itself up to an hour old and the server polls hourly, so 1–2 h is normal;
      the rule is meant to catch a stopped server, not market drift.
    All checks are `pcall`-wrapped; any Lua error inside them becomes `api-changed`, never a loud error.
  - **In-game indicator** (Alper's request): a small text badge (`FontString` on a tiny frame) anchored to the
    top-right of `ProfessionsFrame` when it is shown: "Forever Crafter · 23 min" in green when `connected`,
    orange for `stale`/`wrong-house`/`not-selected`, red for `no-data`/`api-changed`, hidden when
    `no-craftprofit`. Hovering it shows the full status line as a tooltip; clicking it prints `/fc` status.
    Shown via a hook on `ProfessionsFrame:HookScript("OnShow")` once the Blizzard UI exists
    (`Blizzard_Professions` loads on demand; listen for its `ADDON_LOADED`).
  - Slash commands: `/fc` or `/fc status` prints the status line, data age, house, basis, CraftProfit version;
    `/fc basis min|p10|market`; `/fc help`.
  - Chat output only once per login (status line) and on command. No popups.

### What is left to the builder

- Exact Lua formatting of money in the status line (reuse `GetCoinTextureString` if present).
- Badge font/size/offset so it does not overlap CraftProfit's own elements; the ProfessionsFrame title bar is the
  intended spot.
- Testing the Lua without the game (my call: no Lua interpreter is installed on the Mac, and nothing in
  node_modules parses Lua): add `fengari` (a Lua 5.3 VM in JavaScript) as a dev dependency and run `Core.lua`
  under vitest with a stubbed WoW API (`CreateFrame`, `time`, `UnitFactionGroup`, `C_GameRules`, `C_AddOns`,
  `SlashCmdList`, a fake `CraftProfit.Sources`). That tests the state machine (connected / api-changed /
  wrong-house / stale / no-data), the price basis and that `Data.lua` output parses and loads. Lua 5.1 vs 5.3
  differences do not matter for this code (no integer division, no bit ops). Manual in-game steps stay as the
  final check.
- Whether the "Write now" button also triggers a snapshot or only re-serialises the current one (recommended:
  only re-serialise; the Refresh button exists already).

## Verification (manual, in game, by Alper)

1. Start the server (`npm run dev`), confirm Settings shows the addon line with a recent write time.
2. **First time only: restart the WoW client.** The game discovers new addon folders only at launch; `/reload`
   re-reads files of addons it already knows. From then on `/reload` is enough. Check "Forever Crafter" is
   enabled in the AddOns list at character select.
3. Log in (or `/reload`). Expect one green chat line "Forever Crafter: N prices for Alliance · Normal …".
4. Open Alchemy. Expect the badge "Forever Crafter · N min" in green and CraftProfit's profit tags present
   without having scanned. `/cf status` should name "Forever Crafter" as the source.
5. Compare one recipe's reagent price with the web app's Prices page (same basis, p10): they must match.
6. `/fc basis min`, see the numbers change; `/fc basis p10` to return.

## Known interactions

- **ForeverRecipes 2.7.0** is also installed. It adds unlearned recipes to the same profession window with prices
  from its own AH scan and does not know about CraftProfit. Rows it adds will not show Forever Crafter prices;
  rows for learned recipes come from CraftProfit and will. Nothing to build here; a later version could feed
  ForeverRecipes too.
- `GetAddOnMetadata("CraftProfit", "Version")` is read at `PLAYER_LOGIN` (CraftProfit sets its own `version`
  there too), not at `ADDON_LOADED`.

## Reviewer round (2026-11-29)

A fresh reviewer read this document against CraftProfit's source and the server. It confirmed the registry,
`AUTO_ORDER`, `/cf source <key>`, the options dropdown (built from `Sources.list`), `GetRuleset`, the
`Blizzard_Professions` load pattern and the server hooks. Fixes applied: `PRICES_UPDATED` instead of
`Calc:Invalidate()`; client restart on first install; ruleset spelling and Hardcore; stale rule relative to the
refresh interval; house-keyed schema so a second house needs no schema bump; ForeverRecipes noted.
