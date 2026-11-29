# Item Tooltips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hovering any item name in the app shows a Wowhead-style tooltip built from the game client's own data plus the app's auction and recipe data, with no dependency on Wowhead (blocked in the user's region).

**Architecture:** The recipe importer gains eight more wago.tools tables and writes `data/item-details.json` (one compact record per item: binding, levels, class, effects text, vendor prices). The Hono server serves one record at a time from `GET /api/item/:id`. The React `ItemName` component wraps its link in a Radix tooltip whose content fetches the record on first hover and merges it with prices and recipe cross-references already in the React Query cache.

**Tech Stack:** TypeScript, Hono, papaparse (CSV), React 19, TanStack Query, Radix Tooltip (shadcn `tooltip.tsx`), vitest.

**Spec:** Agreed in chat on 2026-11-23 (no separate spec file). The tooltip shows: name in quality colour, item level, required level, bind type, stack size; "Use:"/"Equip:" effect text from spell descriptions with numbers filled in; flavour text; required profession and skill; vendor sell price, and vendor buy price when a vendor sells it; auction data for the selected house (lowest, 10th percentile, listings, 14-day market value, 24h trend); crafted-by recipe and "used in N recipes"; Wowhead link in the footer.

## Global Constraints

- Money is integer copper; format with `shared/money.ts` (`formatMoney`) or the `Money` component.
- Missing data is shown as missing ("—", "Not listed"), never guessed.
- Shared pure logic lives in `shared/`, is imported with the `.ts` extension, and is unit-tested with vitest.
- Keep CSV parsing defensive: use `pick()` with alternative column names and treat every field as optional.
- This project is not a git repository yet (CLAUDE.md step 8). Skip the commit steps; do not run `git init`.
- After each task: `npm run typecheck && npm test`. After the last task also `npm run build`.
- Project convention: Tailwind utility classes as already used in `src/` (for example `text-emerald-500`, `text-muted-foreground`, `text-q0..q5`).

## Review Focus

1. A spell description with a token the renderer does not know (for example `$PL`, `$<name>`) must still render readable text, with "?" in place of the number, never the raw template or a crash. Test in Task 1.
2. An item with no row in `Item`, `ItemXItemEffect` or `Spell` (common for Forever-specific IDs) must still get a details record with name and prices, and empty `effects`. Test in Task 2.
3. `GET /api/item/:id` for an unknown ID returns 404 JSON, and for a non-numeric ID returns 400, without throwing. Test in Task 3.
4. The tooltip for an item whose details are still loading or failed (old `item-details.json` missing because `npm run recipes` was not re-run) must show the name and whatever price data exists, plus a one-line hint to re-run the import. Covered by the `missing` branch in Task 4.
5. Hovering a reagent inside the expanded breakdown or inside the Prices dialog must not trigger the row click or close the dialog: the trigger keeps `onClick` `stopPropagation` and the tooltip content is rendered in a portal. Checked manually in Task 5.

---

### Task 1: Spell description renderer

**Files:**
- Create: `shared/spelltext.ts`
- Test: `tests/spelltext.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface SpellTextContext {
    /** Effect base points by EffectIndex (0-based) */
    points: number[];
    /** EffectAuraPeriod in ms by EffectIndex (0-based); 0 when none */
    periods: number[];
    /** Spell duration in ms, or null */
    durationMs: number | null;
    /** Resolve another spell referenced as $<id>s1; returns its context or null */
    lookup?: (spellId: number) => SpellTextContext | null;
  }
  export function formatDuration(ms: number): string;      // 15000 -> "15 sec", 120000 -> "2 min", 3600000 -> "1 hour", 90000 -> "1.5 min"
  export function renderSpellText(template: string, ctx: SpellTextContext): string;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { formatDuration, renderSpellText, type SpellTextContext } from "../shared/spelltext.ts";

const ctx = (p: Partial<SpellTextContext> = {}): SpellTextContext => ({ points: [], periods: [], durationMs: null, ...p });

describe("formatDuration", () => {
  it("uses sec, min and hour", () => {
    expect(formatDuration(15000)).toBe("15 sec");
    expect(formatDuration(120000)).toBe("2 min");
    expect(formatDuration(90000)).toBe("1.5 min");
    expect(formatDuration(3600000)).toBe("1 hour");
    expect(formatDuration(7200000)).toBe("2 hours");
  });
});

describe("renderSpellText", () => {
  it("fills $s1 and $d from the context", () => {
    expect(renderSpellText("Increases run speed by $s1% for $d1.", ctx({ points: [50], durationMs: 15000 }))).toBe("Increases run speed by 50% for 15 sec.");
    expect(renderSpellText("Stuns target for $d.", ctx({ durationMs: 3000 }))).toBe("Stuns target for 3 sec.");
  });
  it("supports $s2, $m1, $M1, $w1 and $t1, and negative points are shown as positive", () => {
    expect(renderSpellText("$s2% plus $m1, $M1, $w1 every $t1 sec", ctx({ points: [-12, 150], periods: [2000] }))).toBe("150% plus 12, 12, 12 every 2 sec");
  });
  it("computes $o1 as points times ticks over the duration", () => {
    expect(renderSpellText("Restores $o1 health over $d.", ctx({ points: [10], periods: [2000], durationMs: 10000 }))).toBe("Restores 50 health over 10 sec.");
  });
  it("picks singular or plural from the previous number", () => {
    expect(renderSpellText("Awards $s1 combo $lpoint:points;.", ctx({ points: [1] }))).toBe("Awards 1 combo point.");
    expect(renderSpellText("Awards $s1 combo $lpoint:points;.", ctx({ points: [2] }))).toBe("Awards 2 combo points.");
  });
  it("resolves cross-spell references through lookup", () => {
    const lookup = (id: number) => (id === 1279976 ? ctx({ points: [7] }) : null);
    expect(renderSpellText("$1279976s1 Frost damage", ctx({ lookup }))).toBe("7 Frost damage");
  });
  it("takes the first branch of $?a conditionals and evaluates ${} arithmetic", () => {
    expect(renderSpellText("absorbing $?a14748[${$s1*2}][$s1] damage", ctx({ points: [20] }))).toBe("absorbing 40 damage");
  });
  it("replaces unknown tokens with ? and never throws", () => {
    expect(renderSpellText("Deals $PL damage to $<target>.", ctx())).toBe("Deals ? damage to ?.");
    expect(renderSpellText("Lasts $d.", ctx())).toBe("Lasts ?.");
  });
  it("collapses doubled spaces left by the game text", () => {
    expect(renderSpellText("Stuns.  Lasts $d.", ctx({ durationMs: 2000 }))).toBe("Stuns. Lasts 2 sec.");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/spelltext.test.ts`
Expected: FAIL, module `../shared/spelltext.ts` not found.

- [ ] **Step 3: Implement `shared/spelltext.ts`**

Rules the tests pin:
- Numbers: `Math.abs(Math.round(value))`.
- Token families, all with an optional effect index suffix (default 1): `s|S|m|M|w|b|x` -> `points[i-1]`; `t` -> `periods[i-1]/1000`; `o` -> `points[i-1] * (durationMs / periods[i-1])`; `d` -> `formatDuration(durationMs)`. A leading spell ID (`$1279976s1`) switches the context through `ctx.lookup`.
- `$?...[A][B]` -> `A`; `${expr}` -> substitute tokens then evaluate when the result matches `/^[\d\s+\-*/().]+$/` with `Function`, else "?".
- `$lone:many;` -> singular when the most recent rendered number is exactly 1, else plural.
- Anything else starting with `$` followed by letters, `<`, or digits -> "?".
- Finally replace runs of two or more spaces with one space.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/spelltext.test.ts`
Expected: PASS (9 tests).

---

### Task 2: Import item details

**Files:**
- Modify: `shared/types.ts` (add `ItemDetails`, `ItemEffectLine`, `ItemDetailsFile`)
- Modify: `server/config.ts` (add `paths.itemDetails = data/item-details.json`)
- Modify: `server/lib/recipes-import.ts` (TABLES, `ImportTables`, `buildItemDetails`, write the file in `importRecipes`)
- Modify: `tests/fixtures.ts` (rows for the new tables)
- Test: `tests/importer.test.ts`
- Modify: `CLAUDE.md` (layout line for `item-details.json`; note that `npm run recipes` must be re-run after this change)

**Interfaces:**
- Consumes: `renderSpellText`, `SpellTextContext` from Task 1.
- Produces:
  ```ts
  // shared/types.ts
  export type ItemEffectTrigger = "use" | "equip" | "proc" | "other";
  export interface ItemEffectLine { trigger: ItemEffectTrigger; text: string }
  export interface ItemDetails {
    id: number; name: string; quality: number; itemLevel: number; requiredLevel: number;
    /** ItemSparse.Bonding: 0 none, 1 picked up, 2 equipped, 3 used, 4 quest item */
    bonding: number;
    stackable: number;
    className: string | null; subclassName: string | null; inventoryType: string | null;
    description: string | null;
    requiredSkill: { id: number; name: string; rank: number } | null;
    effects: ItemEffectLine[];
    sellPrice: Copper; buyPrice: Copper; vendorStack: number;
  }
  export interface ItemDetailsFile { build: string; generatedAt: string; items: Record<string, ItemDetails> }
  // server/lib/recipes-import.ts
  export const TABLES = [...existing, "Item", "ItemClass", "ItemSubClass", "ItemXItemEffect", "ItemEffect", "Spell", "SpellMisc", "SpellDuration"] as const;
  export function buildItemDetails(t: ImportTables, build: string): ItemDetailsFile;
  ```

- [ ] **Step 1: Extend `tests/fixtures.ts`**

Add to the returned object (all values strings):
- `Item`: `{ ID: "2459", ClassID: "0", SubclassID: "1", InventoryType: "0" }`, `{ ID: "7453", ClassID: "9", SubclassID: "1", InventoryType: "0" }`, `{ ID: "2996", ClassID: "7", SubclassID: "5", InventoryType: "0" }`.
- `ItemClass`: `{ ID: "1", ClassID: "0", ClassName_lang: "Consumable" }`, `{ ID: "10", ClassID: "9", ClassName_lang: "Recipe" }`, `{ ID: "8", ClassID: "7", ClassName_lang: "Trade Goods" }`.
- `ItemSubClass`: `{ ID: "2", ClassID: "0", SubClassID: "1", DisplayName_lang: "Potion" }`, `{ ID: "50", ClassID: "9", SubClassID: "1", DisplayName_lang: "Leatherworking" }`, `{ ID: "40", ClassID: "7", SubClassID: "5", DisplayName_lang: "Cloth" }`.
- `ItemXItemEffect`: `{ ID: "1", ItemEffectID: "97296", ItemID: "2459" }`, `{ ID: "2", ItemEffectID: "98597", ItemID: "7453" }`.
- `ItemEffect`: `{ ID: "97296", TriggerType: "0", SpellID: "2379", CoolDownMSec: "120000" }`, `{ ID: "98597", TriggerType: "6", SpellID: "7954", CoolDownMSec: "-1" }`.
- `Spell`: `{ ID: "2379", Description_lang: "Increases run speed by $s1% for $d1." }`, `{ ID: "7954", Description_lang: "" }`.
- `SpellMisc`: `{ ID: "321402", SpellID: "2379", DurationIndex: "8" }`.
- `SpellDuration`: `{ ID: "8", Duration: "15000" }`.
- `SpellEffect` gets one more row: `{ ID: "6", SpellID: "2379", EffectIndex: "0", Effect: "6", EffectBasePointsF: "50", EffectAuraPeriod: "0" }`.
- `ItemSparse` gets: `{ ID: "2459", Display_lang: "Swiftness Potion", OverallQualityID: "1", ItemLevel: "15", RequiredLevel: "5", Bonding: "0", Stackable: "5", BuyPrice: "100", SellPrice: "25", VendorStackCount: "1" }` and `{ ID: "7453", Display_lang: "Pattern: Swift Boots", Description_lang: "Teaches you how to craft Swift Boots.", OverallQualityID: "2", ItemLevel: "40", Bonding: "2", Stackable: "1", RequiredSkill: "165", RequiredSkillRank: "175", BuyPrice: "3500", SellPrice: "875", VendorStackCount: "1" }`, and `SkillLine` gets `{ ID: "165", DisplayName_lang: "Leatherworking", CategoryID: "11" }`.
  Update the existing "exports named items only" assertion count from 11 to 13.

- [ ] **Step 2: Write the failing tests** (append to `tests/importer.test.ts`)

```ts
describe("buildItemDetails", () => {
  const { items } = buildItemDetails(fixtureTables(), "x");
  it("renders use effects with duration and cooldown context", () => {
    expect(items["2459"]).toMatchObject({
      name: "Swiftness Potion", quality: 1, itemLevel: 15, requiredLevel: 5, bonding: 0, stackable: 5,
      className: "Consumable", subclassName: "Potion", inventoryType: null, description: null, requiredSkill: null,
      sellPrice: 25, buyPrice: 100, vendorStack: 1,
    });
    expect(items["2459"].effects).toEqual([{ trigger: "use", text: "Increases run speed by 50% for 15 sec. (2 min cooldown)" }]);
  });
  it("keeps recipe description, binding and required skill, and drops effects with empty text", () => {
    expect(items["7453"]).toMatchObject({ bonding: 2, description: "Teaches you how to craft Swift Boots.", requiredSkill: { id: 165, name: "Leatherworking", rank: 175 } });
    expect(items["7453"].effects).toEqual([]);
  });
  it("still produces a record for items with no Item/effect rows", () => {
    expect(items["2589"]).toMatchObject({ name: "Linen Cloth", className: null, effects: [] });
  });
  it("names inventory slots", () => {
    const t = fixtureTables();
    t.Item.push({ ID: "4306", ClassID: "4", SubclassID: "1", InventoryType: "8" });
    expect(buildItemDetails(t, "x").items["4306"].inventoryType).toBe("Feet");
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/importer.test.ts`
Expected: FAIL, `buildItemDetails` is not exported (and TypeScript errors on the fixture shape until `ImportTables` is extended).

- [ ] **Step 4: Implement**

In `recipes-import.ts`:
- Extend `TABLES` and `ImportTables` with the eight tables.
- `buildItemDetails(t, build)`: index `ItemClass` by `ClassID`, `ItemSubClass` by `${ClassID}:${SubClassID}`, `Item` by `ID`, `SkillLine` by `ID`, `Spell` by `ID`, `SpellDuration` by `ID`, `SpellMisc` by `SpellID` (-> `DurationIndex`), `SpellEffect` grouped by `SpellID` into `SpellTextContext` (`points[EffectIndex] = Number(EffectBasePointsF)`, `periods[EffectIndex] = int(EffectAuraPeriod)`), `ItemEffect` by `ID`, `ItemXItemEffect` grouped by `ItemID`. Build one `ItemDetails` per named `ItemSparse` row.
- Trigger mapping: `TriggerType` 0 and 5 -> "use"; 1 -> "equip"; 2 -> "proc"; 6 -> "use"; anything else -> "other". Skip an effect whose rendered text is empty. Append ` (${formatDuration(cd)} cooldown)` when `CoolDownMSec > 1000`.
- `inventoryType` names: 1 Head, 2 Neck, 3 Shoulder, 4 Shirt, 5 Chest, 6 Waist, 7 Legs, 8 Feet, 9 Wrist, 10 Hands, 11 Finger, 12 Trinket, 13 One-Hand, 14 Shield, 15 Ranged, 16 Back, 17 Two-Hand, 18 Bag, 19 Tabard, 20 Chest, 21 Main Hand, 22 Off Hand, 23 Held In Off-hand, 24 Ammo, 25 Thrown, 26 Ranged, 28 Relic; 0 or unknown -> null.
- `importRecipes` also calls `buildItemDetails` and `writeJson(paths.itemDetails, ...)`; log the item-details count.
- `server/config.ts`: `itemDetails: path.join(dataDir, "item-details.json")` next to `items`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run typecheck && npx vitest run tests/importer.test.ts`
Expected: PASS, all existing importer tests plus the 4 new ones.

- [ ] **Step 6: Update CLAUDE.md**

Add `data/item-details.json` (per-item tooltip data) to the Layout section and `shared/spelltext.ts` to the `shared/` line. In "Current state" note: item tooltips need `npm run recipes` re-run once (downloads 8 more tables, ~12 MB, cached afterwards).

---

### Task 3: Serve one item's details

**Files:**
- Create: `server/lib/item-details.ts`
- Modify: `server/index.ts` (route `GET /api/item/:id`; clear the cache after an import finishes)
- Test: `tests/item-details.test.ts`

**Interfaces:**
- Consumes: `ItemDetailsFile`, `ItemDetails` from Task 2; `readJson` from `server/lib/files.ts`; `paths.itemDetails`.
- Produces:
  ```ts
  export async function getItemDetails(id: number, file = paths.itemDetails): Promise<ItemDetails | null>; // null if file missing or id unknown
  export function clearItemDetailsCache(): void;
  ```
  Route: `GET /api/item/:id` -> 200 `ItemDetails`; 400 `{ error }` when `:id` is not a positive integer; 404 `{ error: "No details for item <id>. Re-run the recipe import if this is a known item." }`.

- [ ] **Step 1: Write the failing test**

```ts
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clearItemDetailsCache, getItemDetails } from "../server/lib/item-details.ts";

describe("getItemDetails", () => {
  it("returns the record for a known id and null otherwise, caching the file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fc-details-"));
    const file = path.join(dir, "item-details.json");
    const rec = { id: 2459, name: "Swiftness Potion", quality: 1, itemLevel: 15, requiredLevel: 5, bonding: 0, stackable: 5, className: "Consumable", subclassName: "Potion", inventoryType: null, description: null, requiredSkill: null, effects: [], sellPrice: 25, buyPrice: 100, vendorStack: 1 };
    await writeFile(file, JSON.stringify({ build: "x", generatedAt: "now", items: { "2459": rec } }));
    clearItemDetailsCache();
    expect(await getItemDetails(2459, file)).toEqual(rec);
    expect(await getItemDetails(1, file)).toBeNull();
    await writeFile(file, JSON.stringify({ build: "x", generatedAt: "now", items: {} }));
    expect(await getItemDetails(2459, file)).toEqual(rec); // still cached
    clearItemDetailsCache();
    expect(await getItemDetails(2459, file)).toBeNull();
  });
  it("returns null when the file does not exist", async () => {
    clearItemDetailsCache();
    expect(await getItemDetails(2459, "/nonexistent/item-details.json")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/item-details.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `server/lib/item-details.ts` and the route**

Cache the parsed `ItemDetailsFile` (or `null`) in a module variable keyed by file path. In `server/index.ts` add the route after `/api/items`, and call `clearItemDetailsCache()` inside the import route's `.then(loadRecipesMeta)` chain.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run typecheck && npx vitest run tests/item-details.test.ts`
Expected: PASS (2 tests).

---

### Task 4: Tooltip component and data hooks

**Files:**
- Modify: `src/lib/api.ts` (`api.item`, `useItemDetails`, `useItemRecipeIndex`)
- Create: `src/components/item-tooltip.tsx`
- Modify: `src/components/item-name.tsx`

**Interfaces:**
- Consumes: `GET /api/item/:id` from Task 3; `usePrices`, `useRecipes`, `useVendorPrices`, `useItems` from `src/lib/api.ts`; `Money` from `src/components/money.tsx`; `Tooltip*` from `src/components/ui/tooltip.tsx`; `BASIS_LABEL` is not needed.
- Produces:
  ```ts
  // src/lib/api.ts
  api.item: (id: number) => Promise<ItemDetails>
  export function useItemDetails(id: number | null, enabled: boolean): UseQueryResult<ItemDetails>  // staleTime Infinity, retry false
  export function useItemRecipeIndex(): { byProduct: Map<number, Recipe[]>; byReagent: Map<number, Recipe[]> }  // memoised over useRecipes().data
  // src/components/item-tooltip.tsx
  export function ItemTooltip({ id, item, children }: { id: number; item?: ItemInfo; children: ReactNode }): JSX.Element
  ```
  `ItemName` keeps its props and markup and wraps the `<a>` in `ItemTooltip`.

- [ ] **Step 1: Add the hooks to `src/lib/api.ts`**

`useItemDetails` has `queryKey: ["item", id]`, `enabled: enabled && id != null`. `useItemRecipeIndex` builds both maps in one pass over `recipes.data?.recipes`.

- [ ] **Step 2: Build `ItemTooltip`**

`ItemTooltip` renders `<Tooltip open={open} onOpenChange={setOpen} delayDuration={150}>`; the trigger is `<TooltipTrigger asChild>{children}</TooltipTrigger>`; the content is `<TooltipContent side="right" align="start" className="bg-popover text-popover-foreground border max-w-sm p-3 text-left text-xs">` containing `<ItemTooltipBody id item open />`. The body component (same file) calls `useItemDetails(id, open)`, `usePrices()`, `useVendorPrices()`, `useItemRecipeIndex()`, `useRecipes()` and renders these blocks in order, each omitted when it has nothing to show:

1. Header: name in quality colour (`text-q{quality}`), then a muted line: `Item level N`, and `Requires Level N` when `requiredLevel > 0`.
2. Bind line from `bonding`: 1 "Binds when picked up", 2 "Binds when equipped", 3 "Binds when used", 4 "Quest Item".
3. Type line: `className · subclassName` and `inventoryType` when present; `Max stack N` when `stackable > 1`.
4. `requiredSkill`: `Requires {name} ({rank})`.
5. Effects: each as `<p className="text-emerald-500">` with prefix `Use: `, `Equip: `, `Chance on hit: ` or none for "other".
6. `description` in `text-amber-300 italic` (the game's yellow flavour text).
7. Vendor: `Sells to vendor for <Money sellPrice>` when `> 0`; `Vendor price <Money unit>` when `vendor.prices[id]` exists.
8. Auction block titled with the current house name: `Lowest`, `10th pct`, `Median`, `Market (14d)` as a 2-column grid of `Money`, then `N listings · M units` and the 24h trend as a signed percentage. When `prices.data` exists but has no entry: `Not listed on this house`.
9. Crafting: `Crafted by: <recipe name> (<profession name>, skill N)` for up to 3 recipes from `byProduct`, and `Used in N recipes` from `byReagent.size`.
10. Footer (muted): `Item #id · Wowhead` where Wowhead is an external link to `https://www.wowhead.com/forever/item=<id>`.

While details are loading show the header from `item` (ItemInfo) only. When the query errored with 404 show the header plus the line `Run the recipe import to get tooltip details.` Price and crafting blocks render regardless of the details query.

- [ ] **Step 3: Wrap `ItemName`**

Replace the returned `<a>` with `<ItemTooltip id={id} item={item}><a ...same props /></ItemTooltip>`. Keep `onClick` `stopPropagation` and the Wowhead href.

- [ ] **Step 4: Verify**

Run: `npm run typecheck && npm test && npm run build`
Expected: all pass; the bundle may grow by a few kB.

---

### Task 5: Regenerate data and check it live

**Files:** none new.

- [ ] **Step 1: Re-run the import**

Run: `npm run recipes`
Expected: log lines for the eight new tables downloading, then `item-details: 19,4xx items` and `Done: 2,523 recipes ...`. `data/item-details.json` exists.

- [ ] **Step 2: Check the API**

Run: `curl -s localhost:8787/api/item/2459` (the dev API port) and `curl -s -o /dev/null -w "%{http_code}" localhost:8787/api/item/abc`
Expected: JSON for Swiftness Potion with `effects[0].text` equal to `Increases run speed by 50% for 15 sec. (2 min cooldown)` (verify the numbers against the real tables; adjust the expectation in words, not the code, if the client data differs), and `400` for the second call.

- [ ] **Step 3: Check three real items**

Run: `curl -s localhost:8787/api/item/7453`, `.../item/279970`, `.../item/118` and read the `effects`, `description`, `requiredSkill`, `bonding` fields. Note any description with a leftover "?" and decide whether a token family is missing from Task 1 (add it with a test if so).

- [ ] **Step 4: Manual look**

Reload localhost:5173, hover "Swiftness Potion" on the Prices page and a reagent inside an expanded crafting row. Confirm: the tooltip opens to the right, the row does not toggle when hovering, the Prices dialog stays open when hovering the title. Ask the user to confirm since no headless browser is installed here.

- [ ] **Step 5: Run the design gates on the edited UI files**

Run: `node ~/.claude/plugins/cache/ux-ui-agent-skills/ux-ui-agent-skills/2.9.8/scripts/gate.mjs verify_states.mjs src/components/item-tooltip.tsx` and the same for `src/components/item-name.tsx`, `src/lib/api.ts` is not UI. Quote the output.
