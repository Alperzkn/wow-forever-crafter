# In-game Addon (CraftProfit price source) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Forever Crafter server writes its hourly house-111 prices into a WoW addon folder, and a small Lua addon offers them to CraftProfit as a price source with a visible status badge.

**Architecture:** A pure serializer turns `PricesResponse` into `Data.lua`; a sync module copies the addon's static files and writes `Data.lua` atomically into `WOW_ADDONS_DIR/ForeverCrafter/` after each refresh. The addon (`Core.lua`) validates the data, picks the house matching the character, registers as CraftProfit source `fc`, computes one of seven states and shows it as a chat line, a `/fc` command and a badge on `ProfessionsFrame`. Lua is tested under fengari (Lua VM in JS) with a stubbed WoW API.

**Tech Stack:** TypeScript (Hono server, vitest), Lua 5.1-style WoW addon, `fengari` + `fengari-interop` dev deps for tests, React Settings page.

**Spec:** `docs/superpowers/specs/2026-11-29-ingame-addon-design.md`

**No git repository exists yet** (CLAUDE.md next step 8). Commit steps are omitted; run `npm run typecheck && npm test && npm run build` at the end of every task instead.

## Global Constraints

- Money is integer copper everywhere; `market == null` is written as `0`; the addon treats `0` as "unknown" and falls back to `p10`.
- `## Interface: 16001`; Lua must avoid 5.3-only syntax (`//`, bit ops, `goto`) so it runs on the game's 5.1 and fengari's 5.3 alike.
- Source key is exactly `fc`; display name "Forever Crafter"; tested CraftProfit version constant `"0.5.15"`.
- Data schema `version = 1`, house-keyed (`houses[houseId]`, `preferred`), fields exactly as in the spec.
- Every call into `CraftProfit` is `pcall`-wrapped; the addon must never raise a Lua error at load or login.
- Server never reads `.env`; never writes outside `WOW_ADDONS_DIR/ForeverCrafter/`; all writes atomic (temp + rename).
- Missing price → `nil`/`—`, never a guess. Stale rule: age > 3 × `refreshMinutes` seconds×60.
- States and their chat lines are the spec's exact copy (section "Monitoring the CraftProfit dependency").

## Review Focus

1. A house name with a quote or backslash must not break `Data.lua` syntax → Task 1 test "escapes the house name".
2. Server clock ahead of the game's clock gives a negative age → Task 4 test "clamps a negative age to 0".
3. Exported house has `ruleset = nil` (RP houses) → it matches on faction alone, no orange badge → Task 4 test "matches a house with unknown ruleset on faction alone".
4. `WOW_ADDONS_DIR` points to a missing or unwritable folder → status carries the error, refresh still succeeds → Task 2 test "reports an error instead of throwing" and Task 3 wiring (`try/catch` around the export).
5. CraftProfit is installed but disabled at character select → `no-craftprofit`, badge hidden, no error → Task 4 test "reports no-craftprofit when the global is absent".

---

## File structure

- Create `server/lib/addon-export.ts` — pure: `renderDataLua(input)`; `luaString(s)`; `toUnixSeconds(iso)`.
- Create `server/lib/addon-sync.ts` — filesystem: resolve dir, copy static addon files, atomic write, status.
- Modify `server/config.ts` — `wowAddonsDir` from `WOW_ADDONS_DIR` (raw string or null) + `addonSourceDir`.
- Modify `server/lib/store.ts` — `setAfterRefresh(cb)` hook called at the end of `refreshTracked`.
- Modify `server/index.ts` — wire export after refresh, `/api/status.addon`, `POST /api/addon/write`.
- Modify `shared/types.ts` — `AddonStatus`, `StatusResponse.addon`.
- Create `addon/ForeverCrafter/ForeverCrafter.toc`, `addon/ForeverCrafter/Core.lua` (shipped to the game by sync).
- Create `tests/lua/wow-stub.lua` — fake WoW API + fake CraftProfit for tests.
- Create `tests/lua/run.ts` — fengari helper: `newWowState(opts)` returns `{ run(lua), get(path) }`.
- Create `tests/addon-export.test.ts`, `tests/addon-sync.test.ts`, `tests/addon-core.test.ts`.
- Modify `src/lib/api.ts`, `src/pages/settings.tsx` — addon status line + "Write now".
- Modify `.env.example`, `README.md`, `CLAUDE.md`.

---

### Task 1: `Data.lua` serializer

**Files:**
- Create: `server/lib/addon-export.ts`
- Test: `tests/addon-export.test.ts`, `tests/lua/run.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface AddonHouseExport { id: number; name: string; faction: "Alliance" | "Horde" | "Neutral" | null; ruleset: Ruleset | null; fetchedAt: number /* unix s */; prices: Record<string, PriceEntry>; }
  export interface AddonExportInput { writtenAt: number; refreshMinutes: number; region: string; build: string | null; preferred: number; houses: AddonHouseExport[]; }
  export function renderDataLua(input: AddonExportInput): string;
  export function luaString(s: string): string;        // "…" with \\ \" \n escaped
  export function toUnixSeconds(iso: string): number;   // Math.floor(Date.parse(iso) / 1000)
  ```
- `tests/lua/run.ts`: `export function newLua(): { run(code: string, chunkName?: string): void; get(path: string): unknown }` using `fengari` (`lauxlib.luaL_newstate`, `lualib.luaL_openlibs`, `lauxlib.luaL_loadstring`, `lua_pcall`) and `fengari-interop` (`tojs`) to read globals by dotted path.

- [ ] **Step 1: Install test deps**

Run: `npm i -D fengari@0.1.5 fengari-interop@0.1.4`

- [ ] **Step 2: Write `tests/lua/run.ts`** (helper, no test of its own; it is exercised by Step 3)

- [ ] **Step 3: Write the failing tests**

```ts
const entry = (p10: number, market: number | null = null): PriceEntry => ({ min: p10 - 10, p10, median: p10 + 50, quantity: 843, listings: 37, market, trend: null });
const input: AddonExportInput = { writtenAt: 1764450120, refreshMinutes: 60, region: "eu", build: "1.60.1.71139", preferred: 111,
  houses: [{ id: 111, name: 'Alliance "Main" \\ House', faction: "Alliance", ruleset: "Normal", fetchedAt: 1764450000, prices: { "2589": entry(1250, 1320), "2996": entry(400) } }] };

it("renders loadable Lua with the schema fields", () => {
  const L = newLua(); L.run(renderDataLua(input), "Data.lua");
  expect(L.get("ForeverCrafterData.version")).toBe(1);
  expect(L.get("ForeverCrafterData.preferred")).toBe(111);
  expect(L.get("ForeverCrafterData.refreshMinutes")).toBe(60);
  expect(L.get("ForeverCrafterData.houses.111.ruleset")).toBe("Normal");
  expect(L.get("ForeverCrafterData.houses.111.fetchedAt")).toBe(1764450000);
  expect(L.get("ForeverCrafterData.houses.111.prices.2589")).toEqual([1240, 1250, 1300, 1320, 843, 37]);
});
it("writes a null market as 0 and a null ruleset as nil", () => {
  const L = newLua(); L.run(renderDataLua({ ...input, houses: [{ ...input.houses[0], ruleset: null }] }));
  expect(L.get("ForeverCrafterData.houses.111.prices.2996")).toEqual([390, 400, 450, 0, 843, 37]);
  expect(L.get("ForeverCrafterData.houses.111.ruleset")).toBeUndefined();
});
it("escapes the house name", () => {
  const L = newLua(); L.run(renderDataLua(input));
  expect(L.get("ForeverCrafterData.houses.111.name")).toBe('Alliance "Main" \\ House');
});
it("renders an empty snapshot as an empty prices table", () => {
  const L = newLua(); L.run(renderDataLua({ ...input, houses: [{ ...input.houses[0], prices: {} }] }));
  expect(L.get("ForeverCrafterData.houses.111.prices")).toEqual({});
});
it("sorts item ids numerically for stable output", () => {
  const lua = renderDataLua(input);
  expect(lua.indexOf("[2589]")).toBeLessThan(lua.indexOf("[2996]"));
});
it("converts ISO timestamps to unix seconds", () => { expect(toUnixSeconds("2026-11-29T21:00:00.000Z")).toBe(1764450000); });
```

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run tests/addon-export.test.ts` — Expected: FAIL, cannot find module `../server/lib/addon-export.ts`.

- [ ] **Step 5: Implement `server/lib/addon-export.ts`**

Output layout: header comment `-- Generated by Forever Crafter; do not edit`, then `ForeverCrafterData = { version = 1, writtenAt = …, refreshMinutes = …, region = "…", build = "…" | nil, preferred = …, houses = { [111] = { name = …, faction = …, ruleset = … | nil, fetchedAt = …, prices = { [2589] = { min, p10, median, market|0, quantity, listings }, … } } } }`. Omit `ruleset`/`faction`/`build` lines when null. Integers via `Math.round`.

- [ ] **Step 6: Run to verify pass**

Run: `npx vitest run tests/addon-export.test.ts` — Expected: 6 passed.

- [ ] **Step 7: `npm run typecheck && npm test`**

---

### Task 2: Addon folder sync and atomic write

**Files:**
- Create: `server/lib/addon-sync.ts`
- Create: `addon/ForeverCrafter/ForeverCrafter.toc` (placeholder content is fine here; Task 4 fills it)
- Create: `addon/ForeverCrafter/Core.lua` (placeholder `-- Forever Crafter`; Task 4 fills it)
- Test: `tests/addon-sync.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const MAC_DEFAULT_ADDONS_DIR = "/Applications/World of Warcraft/_forever_/Interface/AddOns";
  export function resolveAddonsDir(envValue: string | null, exists: (p: string) => boolean = fs.existsSync): string | null; // env wins; else Mac default if it exists; else null
  export const ADDON_FILES = ["ForeverCrafter.toc", "Core.lua"] as const;
  export async function syncAddonFiles(sourceDir: string, addonsDir: string): Promise<string[]>; // copies ADDON_FILES into addonsDir/ForeverCrafter when missing or different; returns names copied
  export async function writeAddonData(addonsDir: string, lua: string): Promise<string>;       // atomic write of ForeverCrafter/Data.lua; returns the path
  export interface AddonStatus { enabled: boolean; dir: string | null; lastWrittenAt: string | null; houseId: number | null; error: string | null; }
  ```
- Consumes: nothing from Task 1 (the orchestration lives in Task 3).

- [ ] **Step 1: Write the failing tests** (tmp dirs via `mkdtemp`)

```ts
it("prefers WOW_ADDONS_DIR, then the Mac default when it exists, else null", () => {
  expect(resolveAddonsDir("/x/AddOns", () => false)).toBe("/x/AddOns");
  expect(resolveAddonsDir(null, (p) => p === MAC_DEFAULT_ADDONS_DIR)).toBe(MAC_DEFAULT_ADDONS_DIR);
  expect(resolveAddonsDir("", () => false)).toBeNull();
});
it("copies the addon files once and again only when they change", async () => {
  // source dir with toc + Core.lua → first sync returns both names; second returns []; after editing Core.lua returns ["Core.lua"]
});
it("writes Data.lua atomically and leaves no temp file", async () => {
  const p = await writeAddonData(dir, "ForeverCrafterData = {}");
  expect(p).toBe(path.join(dir, "ForeverCrafter", "Data.lua"));
  expect(await readdir(path.join(dir, "ForeverCrafter"))).toEqual(["Data.lua"]);
});
it("reports an error instead of throwing when the folder cannot be written", async () => {
  await expect(writeAddonData("/nonexistent/root/AddOns", "x")).rejects.toThrow(); // caller (Task 3) converts to status.error
});
```

- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/addon-sync.test.ts` → module not found.

- [ ] **Step 3: Implement `server/lib/addon-sync.ts`**

`writeAddonData`: `mkdir -p`, write `Data.lua.tmp-<pid>`, `rename` over `Data.lua`. `syncAddonFiles`: compare file contents (read both, string equality) before copying.

- [ ] **Step 4: Run to verify pass**, then `npm run typecheck && npm test`.

---

### Task 3: Server wiring, status and manual write

**Files:**
- Modify: `server/config.ts` (add `wowAddonsDir: process.env.WOW_ADDONS_DIR?.trim() || null`, `addonSourceDir: path.join(root, "addon", "ForeverCrafter")`)
- Modify: `shared/types.ts` (`AddonStatus` moves here; `StatusResponse.addon: AddonStatus`)
- Modify: `server/lib/store.ts:132-150` (`setAfterRefresh`), `server/index.ts`
- Create: `server/lib/addon.ts` — orchestration: `exportAddon(): Promise<AddonStatus>`, `addonStatus(): AddonStatus`
- Test: `tests/addon.test.ts`

**Interfaces:**
- Consumes: Task 1 `renderDataLua`, `toUnixSeconds`; Task 2 `resolveAddonsDir`, `syncAddonFiles`, `writeAddonData`; store `getPrices`, `getTracked`, `listHouses`; `preferredHouse`, `houseGroup` from `shared/houses.ts`.
- Produces:
  ```ts
  // server/lib/addon.ts
  export function buildExportInput(deps: { tracked: number[]; houses: HouseInfo[]; prices: (id: number) => PricesResponse; refreshMinutes: number; region: string; build: string | null; now?: number }): AddonExportInput | null; // null when no preferred house or it has no snapshot
  export async function exportAddon(): Promise<AddonStatus>;   // resolves dir, syncs files, writes Data.lua, updates status; never throws
  export function addonStatus(): AddonStatus;
  // store.ts
  export function setAfterRefresh(cb: (() => Promise<void>) | null): void; // awaited (and errors logged) at the end of refreshTracked, after persist()
  ```

- [ ] **Step 1: Write the failing tests for `buildExportInput`**

```ts
it("exports the preferred (Normal) house with faction and ruleset from shared/houses", () => {
  const input = buildExportInput({ tracked: [110, 111], houses: [{ id: 110, name: "Alliance Auction House", faction: "Alliance" }, { id: 111, name: "Alliance Auction House", faction: "Alliance" }], prices: (id) => ({ houseId: id, houseName: "Alliance Auction House", fetchedAt: "2026-11-29T21:00:00.000Z", items: {} }), refreshMinutes: 60, region: "eu", build: "b", now: 1764450120_000 });
  expect(input?.preferred).toBe(111);
  expect(input?.houses.map((h) => h.id)).toEqual([111]);
  expect(input?.houses[0]).toMatchObject({ faction: "Alliance", ruleset: "Normal", fetchedAt: 1764450000 });
  expect(input?.writtenAt).toBe(1764450120);
});
it("returns null when the preferred house has no snapshot yet", () => { /* prices → fetchedAt: null */ });
```

- [ ] **Step 2: Run to verify failure**, **Step 3: implement `buildExportInput`**, **Step 4: verify pass.**

- [ ] **Step 5: Wire the server** (no unit test; verified by Step 6)
  - `store.ts`: module-level `afterRefresh` callback; call it in `refreshTracked` after `await persist()` inside the `try`, wrapped in its own try/catch that logs `[addon]`.
  - `index.ts`: `setAfterRefresh(() => exportAddon().then(() => undefined))` after `initStore()`; call `void exportAddon()` once at startup when a snapshot exists; add `addon: addonStatus()` to `/api/status`; add `app.post("/api/addon/write", async (c) => c.json(await exportAddon()))`.
  - `exportAddon` with no dir → `{ enabled: false, dir: null, lastWrittenAt: null, houseId: null, error: "WOW_ADDONS_DIR is not set and the default folder was not found" }`; with dir but nothing to export → `enabled: true, error: "No snapshot for the preferred house yet"`; failures → `error: err.message`. `build` from `recipesMeta?.build` (pass a getter into `exportAddon` via `configureAddon({ build: () => recipesMeta?.build ?? null })`).

- [ ] **Step 6: Verify end to end against demo data**

Run: `DATA_DIR=/tmp/fc-demo npx tsx tests/make-demo-data.ts` then start the server with `DATA_DIR=/tmp/fc-demo BLIZZARD_CLIENT_ID=x BLIZZARD_CLIENT_SECRET=x REFRESH_MINUTES=0 WOW_ADDONS_DIR=/tmp/fc-addons PORT=8790 npx tsx server/index.ts` and `curl -s -X POST localhost:8790/api/addon/write`.
Expected: JSON with `enabled: true`, `houseId` set, `error: null`; `/tmp/fc-addons/ForeverCrafter/` contains `ForeverCrafter.toc`, `Core.lua`, `Data.lua`; `Data.lua` loads under fengari (`npx tsx -e` with `tests/lua/run.ts`).

- [ ] **Step 7: `npm run typecheck && npm test && npm run build`**

---

### Task 4: Addon core — data, house selection, prices, CraftProfit registration, states

**Files:**
- Create: `addon/ForeverCrafter/ForeverCrafter.toc`, `addon/ForeverCrafter/Core.lua` (replacing placeholders)
- Create: `tests/lua/wow-stub.lua`
- Test: `tests/addon-core.test.ts`

**Interfaces:**
- `.toc` content:
  ```
  ## Interface: 16001
  ## Title: Forever Crafter
  ## Notes: Auction prices from the Forever Crafter app as a CraftProfit price source
  ## Version: 0.1.0
  ## OptionalDeps: CraftProfit
  ## SavedVariables: ForeverCrafterDB
  Data.lua
  Core.lua
  ```
- `Core.lua` public surface (global `ForeverCrafter`, abbreviated `FC`):
  ```lua
  FC.TESTED_CRAFTPROFIT = "0.5.15"
  FC.state      -- "connected" | "not-selected" | "api-changed" | "no-craftprofit" | "no-data" | "wrong-house" | "stale"
  FC.house      -- selected house table from ForeverCrafterData.houses, or nil
  FC.houseId
  FC.count      -- number of priced items in FC.house
  FC.db         -- ForeverCrafterDB, { basis = "p10" }
  function FC:HandleEvent(event, arg1)         -- ADDON_LOADED(name), PLAYER_LOGIN
  function FC:Price(itemID, basis)             -- copper or nil; basis "min"|"p10"|"market" (market 0 → p10)
  function FC:Age()                            -- seconds since FC.house.fetchedAt, clamped ≥ 0, or nil
  function FC:CharacterHouse()                 -- faction, ruleset ("Normal"|"PvP"|"RP"|"RP-PvP"|"Hardcore")
  function FC:Evaluate()                       -- recomputes FC.state (and FC.detail, the full status sentence)
  function FC:StatusLine()                     -- the spec's exact chat sentence for the current state
  function FC:SetBasis(basis)                  -- validates, saves, fires CraftProfit "PRICES_UPDATED"
  ```
- `tests/lua/wow-stub.lua` defines: `CreateFrame` (table with `RegisterEvent`, `SetScript`, `HookScript`, `SetPoint`, `SetSize`, `Show`, `Hide`, `IsShown`, `EnableMouse`, `SetFrameStrata`, `CreateFontString` → `{SetText, GetText, SetTextColor, SetPoint, SetFontObject, Show, Hide}`; the stub records `_G.__frames`), `time` (returns `_G.__now`), `UnitFactionGroup` (returns `_G.__faction`), `Enum.GameRule = { PvPRuleset = 1, RPRuleset = 2, HardcoreRuleset = 3 }`, `C_GameRules.IsGameRuleActive(rule)` (reads `_G.__rules[rule]`), `C_AddOns.GetAddOnMetadata(name, key)` (reads `_G.__meta[name][key]`), `SlashCmdList = {}`, `print` (appends to `_G.__chat`), `DEFAULT_CHAT_FRAME = { AddMessage = function(_, msg) … end }`, `GameTooltip` (no-ops), `wipe`, `strsplit`, `hooksecurefunc` (no-op), and `function MakeCraftProfit(version)` building a fake `_G.CraftProfit` with `version`, `Sources = { list = {}, byKey = {}, AUTO_ORDER = {"auctionator","tsm","craftprofit"}, Register, Get, Resolve (returns byKey[AUTO_ORDER[1]] when it IsAvailable() and HasData()) }`, `Fire(event, …)` recording to `_G.__fired`, and `settings = { source = "auto" }`.
- Test helper in `tests/addon-core.test.ts`: `boot({ data?: string, craftprofit?: string | false, faction = "Alliance", rules = {}, now = 1764453600 })` → runs stub, optional `MakeCraftProfit`, data chunk, `Core.lua` via `newLua().run(fs.readFileSync("addon/ForeverCrafter/Core.lua"))` with chunk args emulated by prepending `local ADDON_NAME = "ForeverCrafter"`, then `FC:HandleEvent("ADDON_LOADED","ForeverCrafter")` and `FC:HandleEvent("PLAYER_LOGIN")`. Data fixture = `renderDataLua(...)` from Task 1 with house 111 (Alliance/Normal, fetchedAt 1764450000, items 2589 and 2996 as in Task 1).

- [ ] **Step 1: Write the failing tests**

```ts
it("loads the data, picks the preferred house and counts prices", () => { const L = boot(); expect(L.get("ForeverCrafter.houseId")).toBe(111); expect(L.get("ForeverCrafter.count")).toBe(2); });
it("returns prices by basis and falls back from market 0 to p10", () => { /* Price(2589,"p10")=1250, ("min")=1240, ("market")=1320; Price(2996,"market")=400; Price(999,"p10")=nil */ });
it("registers as CraftProfit source fc first in AUTO_ORDER and reports connected", () => {
  const L = boot(); expect(L.get("CraftProfit.Sources.AUTO_ORDER.1")).toBe("fc"); expect(L.get("CraftProfit.Sources.byKey.fc.name")).toBe("Forever Crafter");
  expect(L.get("ForeverCrafter.state")).toBe("connected");
  expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: 2 prices for Alliance · Normal (house 111), 60 min old. CraftProfit source: Forever Crafter.");
});
it("reports not-selected when CraftProfit resolves another source", () => { /* craftprofit stub settings.source = "auctionator" with an available auctionator def → state "not-selected", detail ends "CraftProfit is using Auctionator; type /cf source fc to switch." */ });
it("reports api-changed when the registry is missing", () => { /* MakeCraftProfit then CraftProfit.Sources = nil → "api-changed"; detail "Forever Crafter: CraftProfit 0.5.15 changed its price-source API; prices are not connected. Tested with 0.5.15." */ });
it("reports no-craftprofit when the global is absent", () => { boot({ craftprofit: false }) → state "no-craftprofit" });
it("reports no-data when ForeverCrafterData is missing or the wrong version", () => { boot({ data: "" }) and boot({ data: "ForeverCrafterData = { version = 2 }" }) → "no-data"; CraftProfit source fc IsAvailable() false });
it("reports wrong-house for a Horde PvP character but still uses the preferred house", () => { boot({ faction: "Horde", rules: { 1: true } }) → state "wrong-house", houseId 111, detail contains "data is for Alliance · Normal but this character is Horde · PvP" });
it("matches a house with unknown ruleset on faction alone", () => { data with ruleset nil, faction Alliance; character Alliance RP → "connected" });
it("reports stale after 3 × refreshMinutes", () => { boot({ now: 1764450000 + 3*3600 + 1 }) → "stale"; detail ends with "(stale)" });
it("clamps a negative age to 0", () => { boot({ now: 1764449000 }) → Age() 0, state "connected" });
it("SetBasis saves and fires PRICES_UPDATED", () => { run "ForeverCrafter:SetBasis('min')" → db.basis "min", __fired[1] == {"PRICES_UPDATED","fc"}; "SetBasis('bogus')" leaves "min" });
```

- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/addon-core.test.ts` → `ForeverCrafter` global nil.

- [ ] **Step 3: Write `tests/lua/wow-stub.lua`, the `.toc`, and `Core.lua`**

`Core.lua` structure: locals; `FC = ForeverCrafter or {}`; `ForeverCrafter = FC`; a frame registered for `ADDON_LOADED` and `PLAYER_LOGIN` whose `OnEvent` calls `FC:HandleEvent`. `HandleEvent("ADDON_LOADED", "ForeverCrafter")`: init `ForeverCrafterDB`, `LoadData()`, `SelectHouse()`, `RegisterWithCraftProfit()`. `HandleEvent("PLAYER_LOGIN")`: read CraftProfit version, `Evaluate()`, print `StatusLine()` once. `Evaluate()` order: no-data → no-craftprofit → api-changed → wrong-house → not-selected → stale → connected. Ruleset mapping: `RPPvP → "RP-PvP"`. All CraftProfit access via one `local function CP() return rawget(_G, "CraftProfit") end` and `pcall`. Badge/slash commands are Task 5; keep `Core.lua` free of UI here except the event frame.

- [ ] **Step 4: Run to verify pass** — 12 passed. Then `npm run typecheck && npm test`.

---

### Task 5: Slash commands and the ProfessionsFrame badge

**Files:**
- Modify: `addon/ForeverCrafter/Core.lua` (append a UI section)
- Test: `tests/addon-core.test.ts` (new describe block)

**Interfaces:**
- `SLASH_FOREVERCRAFTER1 = "/fc"`; `SlashCmdList.FOREVERCRAFTER(msg)`: `""`/`"status"` → prints `FC:StatusLine()` plus `"Basis: p10 · Data written <n> min ago · CraftProfit <version> (tested with 0.5.15)"`; `"basis <x>"` → `FC:SetBasis(x)` and prints `"Forever Crafter: price basis is now <x>."` or `"Forever Crafter: basis must be min, p10 or market."`; `"help"` → the three usages.
- `FC:EnsureBadge()`: when `ProfessionsFrame` exists, creates once a frame `ForeverCrafterBadge` parented to `ProfessionsFrame`, anchored `TOPRIGHT` at `(-60, -4)`, with a FontString `GameFontNormalSmall`; `FC:UpdateBadge()` sets text `"Forever Crafter · <age> min"` (or `"Forever Crafter"` when no age) and colour by state: green `(0.3, 0.9, 0.3)` for connected; orange `(1, 0.6, 0.1)` for stale/wrong-house/not-selected; red `(0.9, 0.3, 0.3)` for no-data/api-changed; hidden for no-craftprofit. Tooltip: `GameTooltip:AddLine(FC.detail)`. Click prints status. Listens for `ADDON_LOADED` of `Blizzard_Professions` and hooks `ProfessionsFrame:HookScript("OnShow", …)`.

- [ ] **Step 1: Write the failing tests**

```ts
it("/fc prints the status line and the basis", () => { run `SlashCmdList.FOREVERCRAFTER("")` → __chat[last-1] == detail, __chat[last] starts with "Basis: p10" });
it("/fc basis min switches and /fc basis bogus complains", () => { … });
it("creates the badge when Blizzard_Professions loads and colours it by state", () => {
  run `ProfessionsFrame = CreateFrame("Frame")` then `ForeverCrafter:HandleEvent("ADDON_LOADED", "Blizzard_Professions")`; trigger the recorded OnShow hook;
  expect(get("__frames.ForeverCrafterBadge.text.text")).toBe("Forever Crafter · 60 min"); expect(get("__frames.ForeverCrafterBadge.text.color")).toEqual([0.3, 0.9, 0.3]);
});
it("hides the badge when CraftProfit is absent", () => { boot({ craftprofit: false }) → badge `shown` false });
```

- [ ] **Step 2: Run to verify failure**, **Step 3: implement**, **Step 4: verify pass**, then `npm run typecheck && npm test`.

---

### Task 6: Settings page status line and docs

**Files:**
- Modify: `src/lib/api.ts` (`api.addonWrite: () => request<AddonStatus>("/api/addon/write", { method: "POST" })`), `src/pages/settings.tsx` (new `AddonCard` after `HousesCard`)
- Modify: `.env.example`, `README.md`, `CLAUDE.md`

**Interfaces:**
- `AddonCard` reads `useStatus().data?.addon`; copy:
  - title "In-game addon", description "Writes the preferred house's prices into WoW's AddOns folder for the Forever Crafter addon (a CraftProfit price source). The game reads it at login or after /reload."
  - enabled & no error: `Writing house {houseId} to {dir}/ForeverCrafter · last written {time}`; enabled & error: the error in `text-red-500`; disabled: "Off: set WOW_ADDONS_DIR in .env (on a Mac the default folder was not found)."
  - `CardAction`: Button "Write now" → `api.addonWrite`, invalidates `["status"]`, disabled while pending or when `!addon?.enabled`.

- [ ] **Step 1: Implement `AddonCard`** (UI, no unit test; verified in Step 2)
- [ ] **Step 2: Verify in the browser** against the demo server from Task 3 Step 6: the card shows the directory and "last written" time; "Write now" updates it. Run the design gate: `node /Users/alperzkn/.claude/plugins/cache/ux-ui-agent-skills/ux-ui-agent-skills/2.9.8/scripts/gate.mjs verify_states.mjs src/pages/settings.tsx` → OK.
- [ ] **Step 3: Docs**
  - `.env.example`: `# Optional: WoW Forever AddOns folder; the server writes the Forever Crafter addon + prices there (Mac default is detected)` / `# WOW_ADDONS_DIR=/Applications/World of Warcraft/_forever_/Interface/AddOns`.
  - `README.md`: section "In-game addon (CraftProfit price source)" with install (first time: restart the client; enable "Forever Crafter"), `/fc` commands, the badge colours, and the stale rule.
  - `CLAUDE.md`: Layout entries for `addon/`, `server/lib/addon*.ts`, `tests/lua/`; a short "In-game addon (Nov 30)" section; next-step 10 marked done.
- [ ] **Step 4: `npm run typecheck && npm test && npm run build`**

---

## Self-review notes

- Spec coverage: server side (Tasks 1–3), addon registration/states/monitoring (Task 4), `/fc` + badge indicator (Task 5), Settings line + "Write now" + docs (Task 6), fengari testing (Tasks 1, 4, 5), first-install restart note (Task 6 README). Verification by Alper in game is manual, per spec.
- Names used across tasks: `renderDataLua`, `toUnixSeconds`, `AddonExportInput`, `AddonHouseExport`, `resolveAddonsDir`, `syncAddonFiles`, `writeAddonData`, `AddonStatus`, `buildExportInput`, `exportAddon`, `addonStatus`, `setAfterRefresh`, `newLua`, `FC:HandleEvent/Price/Age/Evaluate/StatusLine/SetBasis/EnsureBadge/UpdateBadge`.
- Review Focus items 1–5 are pinned to tests in Tasks 1, 4, 4, 2(+3), 4.
