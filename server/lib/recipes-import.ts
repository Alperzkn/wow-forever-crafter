import fs from "node:fs/promises";
import path from "node:path";
import Papa from "papaparse";
import type {
  ItemDetails,
  ItemDetailsFile,
  ItemEffectLine,
  ItemEffectTrigger,
  ItemRow,
  ItemsFile,
  Profession,
  Recipe,
  RecipeData,
  RecipeKind,
} from "../../shared/types.ts";
import { formatDuration, renderSpellText, type SpellTextContext } from "../../shared/spelltext.ts";
import { config, paths } from "../config.ts";
import { writeJson } from "./files.ts";

/**
 * Builds recipes.json and items.json from the WoW: Forever client's DB2 tables,
 * downloaded as CSV from wago.tools:
 *
 *   SkillLine         profession list (CategoryID 11 = primary, 9 = secondary)
 *   SkillLineAbility  which spell belongs to which profession + skill thresholds
 *   SpellReagents     reagents and counts per spell
 *   SpellEffect       created item (effect 24) or enchant (effect 53)
 *   SpellName         recipe names
 *   ItemSparse        item names, quality, vendor prices, binding, levels, description
 *
 * Tooltip-only tables (data/item-details.json):
 *   Item              class / subclass / inventory slot ids
 *   ItemClass, ItemSubClass   their names
 *   ItemXItemEffect, ItemEffect   item -> spell ("Use: …"), trigger type, cooldown
 *   Spell             spell description templates
 *   SpellMisc, SpellDuration  spell duration for $d
 *   ManifestInterfaceData     Item.IconFileDataID -> icon file name
 */

const WAGO = "https://wago.tools";
export const TABLES = [
  "SkillLine",
  "SkillLineAbility",
  "SpellReagents",
  "SpellEffect",
  "SpellName",
  "ItemSparse",
  "Item",
  "ItemClass",
  "ItemSubClass",
  "ItemXItemEffect",
  "ItemEffect",
  "Spell",
  "SpellMisc",
  "SpellDuration",
  "ManifestInterfaceData",
] as const;
type Table = (typeof TABLES)[number];
type Row = Record<string, string>;

const EFFECT_CREATE_ITEM = 24;
const EFFECT_ENCHANT_ITEM = 53;
const EFFECT_ENCHANT_ITEM_TEMPORARY = 54;
const CATEGORY_PRIMARY = 11;
const CATEGORY_SECONDARY = 9;
/** Fallback if wago.tools' build list can't be read. Last Forever build seen in public tools (Nov 2026). */
export const FALLBACK_BUILD = "1.60.1.70790";

export type Logger = (line: string) => void;

// ---------- build discovery ----------

interface WagoBuild {
  version: string;
  product?: string;
  created_at?: string;
}

/** Pick the newest WoW: Forever build listed by wago.tools. */
export function pickForeverBuild(builds: unknown): string | null {
  const candidates: WagoBuild[] = [];
  const visit = (product: string, list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const b of list) {
      if (b && typeof b === "object" && typeof (b as WagoBuild).version === "string") {
        candidates.push({ ...(b as WagoBuild), product: (b as WagoBuild).product ?? product });
      }
    }
  };
  if (Array.isArray(builds)) visit("", builds);
  else if (builds && typeof builds === "object") {
    for (const [product, list] of Object.entries(builds)) visit(product, list);
  }
  const forever = candidates.filter((b) => /forever/i.test(b.product ?? "") || /^1\.6\d\./.test(b.version));
  if (!forever.length) return null;
  const key = (v: string) => v.split(".").map((n) => Number(n) || 0);
  forever.sort((a, b) => {
    const ka = key(a.version);
    const kb = key(b.version);
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      if ((ka[i] ?? 0) !== (kb[i] ?? 0)) return (kb[i] ?? 0) - (ka[i] ?? 0);
    }
    return 0;
  });
  return forever[0].version;
}

async function resolveEraBuild(log: Logger): Promise<string | null> {
  try {
    const res = await fetch(`${WAGO}/api/builds`);
    if (res.ok) {
      const build = pickClassicEraBuild(await res.json());
      if (build) log(`Classic Era build for fallback item names: ${build}`);
      return build;
    }
  } catch (err) {
    log(`Classic Era build list unavailable (${(err as Error).message}); no fallback item names this run`);
  }
  return null;
}

async function resolveBuild(log: Logger): Promise<string> {
  if (config.wagoBuild) {
    log(`Using pinned build ${config.wagoBuild} (WAGO_BUILD)`);
    return config.wagoBuild;
  }
  try {
    const res = await fetch(`${WAGO}/api/builds`);
    if (res.ok) {
      const build = pickForeverBuild(await res.json());
      if (build) {
        log(`Newest Forever build on wago.tools: ${build}`);
        return build;
      }
    }
    log(`Could not find a Forever build in wago.tools' list (HTTP ${res.status}); falling back to ${FALLBACK_BUILD}`);
  } catch (err) {
    log(`wago.tools build list unavailable (${(err as Error).message}); falling back to ${FALLBACK_BUILD}`);
  }
  return FALLBACK_BUILD;
}

// ---------- CSV loading ----------

async function loadTable(table: Table, build: string, log: Logger): Promise<Row[]> {
  const dir = path.join(paths.cache, build);
  const file = path.join(dir, `${table}.csv`);
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
    log(`${table}: cached`);
  } catch {
    log(`${table}: downloading…`);
    const res = await fetch(`${WAGO}/db2/${table}/csv?build=${encodeURIComponent(build)}`);
    if (!res.ok) throw new Error(`Download of ${table} for build ${build} failed: HTTP ${res.status}`);
    text = await res.text();
    if (!text.includes(",")) throw new Error(`${table}: unexpected response (not CSV)`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, text);
  }
  const parsed = Papa.parse<Row>(text, { header: true, skipEmptyLines: true });
  log(`${table}: ${parsed.data.length.toLocaleString("en-US")} rows`);
  return parsed.data;
}

// ---------- column helpers (column names differ slightly between builds/exports) ----------

function pick(row: Row, ...names: string[]): string | undefined {
  for (const n of names) if (row[n] !== undefined && row[n] !== "") return row[n];
  return undefined;
}
const int = (v: string | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Find indexed columns like Reagent_0 / Reagent[0] / Reagent0 */
function indexedColumns(headers: string[], base: string): Map<number, string> {
  const re = new RegExp(`^${base}(?:_|\\[)?(\\d+)\\]?$`);
  const out = new Map<number, string>();
  for (const h of headers) {
    const m = re.exec(h);
    if (m) out.set(Number(m[1]), h);
  }
  return out;
}

// ---------- the build ----------

export type ImportTables = Record<Table, Row[]> & {
  /** ItemSparse rows from the newest Classic Era build: names for items the Forever client table lacks (never overrides) */
  ItemSparseFallback?: Row[];
};

/** Placeholder quality for items known only by class (no name in any table). */
export const QUALITY_UNKNOWN = -1;

/**
 * Item rows to export, in priority order: Forever's ItemSparse, then Classic Era rows for ids Forever lacks, then
 * a labelled placeholder ("Item #263015 (Staff)") for ids that only the Item table knows, so traded items without a
 * public name still show their class and can be searched.
 */
export function itemSourceRows(t: ImportTables): Row[] {
  const seen = new Set<number>();
  const out: Row[] = [];
  const add = (r: Row) => {
    const id = int(pick(r, "ID"));
    const name = pick(r, "Display_lang", "Display", "Name_lang");
    if (!id || !name || seen.has(id)) return;
    seen.add(id);
    out.push(r);
  };
  for (const r of t.ItemSparse) add(r);
  for (const r of t.ItemSparseFallback ?? []) add(r);
  const className = new Map<number, string>();
  for (const r of t.ItemClass) className.set(int(pick(r, "ClassID")), pick(r, "ClassName_lang", "ClassName") ?? "");
  const subclassName = new Map<string, string>();
  for (const r of t.ItemSubClass) subclassName.set(`${int(pick(r, "ClassID"))}:${int(pick(r, "SubClassID", "SubclassID"))}`, pick(r, "DisplayName_lang", "DisplayName") ?? "");
  for (const r of t.Item) {
    const id = int(pick(r, "ID"));
    if (!id || seen.has(id)) continue;
    const classId = int(pick(r, "ClassID"));
    const label = [className.get(classId), subclassName.get(`${classId}:${int(pick(r, "SubclassID", "SubClassID"))}`)].filter(Boolean).join(" · ");
    add({ ID: String(id), Display_lang: `Item #${id}${label ? ` (${label})` : ""}`, OverallQualityID: String(QUALITY_UNKNOWN), ItemLevel: "0", BuyPrice: "0", SellPrice: "0", VendorStackCount: "1" });
  }
  return out;
}

/** Pick the newest Classic Era build (its ItemSparse names the classic items Forever's table omits). */
export function pickClassicEraBuild(builds: unknown): string | null {
  if (!builds || typeof builds !== "object" || Array.isArray(builds)) return null;
  const list = (builds as Record<string, unknown>).wow_classic_era;
  if (!Array.isArray(list)) return null;
  const versions = list.map((b) => (b && typeof b === "object" ? (b as WagoBuild).version : null)).filter((v): v is string => typeof v === "string");
  if (!versions.length) return null;
  const key = (v: string) => v.split(".").map((n) => Number(n) || 0);
  versions.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) if ((ka[i] ?? 0) !== (kb[i] ?? 0)) return (kb[i] ?? 0) - (ka[i] ?? 0);
    return 0;
  });
  return versions[0];
}

export function buildRecipeData(t: ImportTables, build: string): { recipes: RecipeData; items: ItemsFile } {
  const generatedAt = new Date().toISOString();

  // Professions
  const profs = new Map<number, Profession>();
  for (const r of t.SkillLine) {
    const cat = int(pick(r, "CategoryID"));
    if (cat !== CATEGORY_PRIMARY && cat !== CATEGORY_SECONDARY) continue;
    const id = int(pick(r, "ID"));
    const name = pick(r, "DisplayName_lang", "DisplayName") ?? `Skill ${id}`;
    profs.set(id, { id, name, secondary: cat === CATEGORY_SECONDARY, recipeCount: 0 });
  }

  // Spell names
  const spellNames = new Map<number, string>();
  for (const r of t.SpellName) spellNames.set(int(pick(r, "ID")), pick(r, "Name_lang", "Name") ?? "");

  // Reagents
  const reagents = new Map<number, { itemId: number; count: number }[]>();
  const headers = t.SpellReagents.length ? Object.keys(t.SpellReagents[0]) : [];
  const reagentCols = indexedColumns(headers, "Reagent");
  const countCols = indexedColumns(headers, "ReagentCount");
  for (const r of t.SpellReagents) {
    const spellId = int(pick(r, "SpellID"));
    const list: { itemId: number; count: number }[] = [];
    for (const [i, col] of [...reagentCols.entries()].sort((a, b) => a[0] - b[0])) {
      const itemId = int(r[col]);
      const count = int(r[countCols.get(i) ?? ""]);
      if (itemId > 0 && count > 0) list.push({ itemId, count });
    }
    if (list.length) reagents.set(spellId, list);
  }

  // Effects: created item or enchant
  const effects = new Map<number, { kind: RecipeKind; productId: number | null; count: number }>();
  for (const r of t.SpellEffect) {
    const spellId = int(pick(r, "SpellID"));
    const effect = int(pick(r, "Effect"));
    const existing = effects.get(spellId);
    if (effect === EFFECT_CREATE_ITEM) {
      const itemId = int(pick(r, "EffectItemType"));
      if (itemId <= 0 || existing?.kind === "item") continue;
      // Newer client builds (incl. Forever 1.60) only have EffectBasePointsF (float).
      const base = Math.round(Number(pick(r, "EffectBasePoints", "EffectBasePointsF")) || 0);
      const die = int(pick(r, "EffectDieSides"));
      // Modern client data: amount = BasePoints (+ random 0..DieSides). Use the average.
      const count = Math.max(1, base + (die > 1 ? (die - 1) / 2 : 0));
      effects.set(spellId, { kind: "item", productId: itemId, count });
    } else if ((effect === EFFECT_ENCHANT_ITEM || effect === EFFECT_ENCHANT_ITEM_TEMPORARY) && !existing) {
      effects.set(spellId, { kind: "enchant", productId: null, count: 1 });
    }
  }

  // Recipes
  const recipes: Recipe[] = [];
  const seen = new Set<string>();
  for (const r of t.SkillLineAbility) {
    const professionId = int(pick(r, "SkillLine"));
    const prof = profs.get(professionId);
    if (!prof) continue;
    const spellId = int(pick(r, "Spell"));
    const spellReagents = reagents.get(spellId);
    if (!spellReagents) continue; // gathering skills, passives, class spells
    const key = `${professionId}:${spellId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const eff = effects.get(spellId);
    const skill = int(pick(r, "MinSkillLineRank"));
    const trivialHigh = int(pick(r, "TrivialSkillLineRankHigh"));
    recipes.push({
      spellId,
      name: spellNames.get(spellId) || `Spell ${spellId}`,
      professionId,
      skill: skill || null,
      trivialHigh: trivialHigh || null,
      productId: eff?.productId ?? null,
      productCount: eff?.count ?? 1,
      reagents: spellReagents,
      kind: eff?.kind ?? "other",
    });
    prof.recipeCount++;
  }
  recipes.sort((a, b) => a.professionId - b.professionId || (a.skill ?? 0) - (b.skill ?? 0) || a.name.localeCompare(b.name));

  // Icons: Item.IconFileDataID -> ManifestInterfaceData.FileName ("INV_Potion_95.blp" -> "inv_potion_95")
  const iconNames = new Map<number, string>();
  for (const r of t.ManifestInterfaceData) {
    const file = pick(r, "FileName");
    if (file) iconNames.set(int(pick(r, "ID")), file.replace(/\.blp$/i, "").toLowerCase());
  }
  const iconByItem = new Map<number, string>();
  for (const r of t.Item) {
    const icon = iconNames.get(int(pick(r, "IconFileDataID")));
    if (icon) iconByItem.set(int(pick(r, "ID")), icon);
  }

  // Items: every named item (Forever table, then Classic Era fallback, then class-only placeholders)
  const items: ItemRow[] = [];
  for (const r of itemSourceRows(t)) {
    const id = int(pick(r, "ID"));
    const name = pick(r, "Display_lang", "Display", "Name_lang")!;
    items.push([
      id,
      name,
      Number(pick(r, "OverallQualityID", "Quality") ?? 0),
      int(pick(r, "ItemLevel")),
      int(pick(r, "BuyPrice")),
      int(pick(r, "SellPrice")),
      Math.max(1, int(pick(r, "VendorStackCount"))),
      iconByItem.get(id) ?? "",
    ]);
  }

  const professions = [...profs.values()].filter((p) => p.recipeCount > 0).sort((a, b) => Number(a.secondary) - Number(b.secondary) || a.name.localeCompare(b.name));

  return {
    recipes: { build, generatedAt, professions, recipes },
    items: { build, generatedAt, items },
  };
}

// ---------- item details (tooltips) ----------

const INVENTORY_TYPE: Record<number, string> = {
  1: "Head",
  2: "Neck",
  3: "Shoulder",
  4: "Shirt",
  5: "Chest",
  6: "Waist",
  7: "Legs",
  8: "Feet",
  9: "Wrist",
  10: "Hands",
  11: "Finger",
  12: "Trinket",
  13: "One-Hand",
  14: "Shield",
  15: "Ranged",
  16: "Back",
  17: "Two-Hand",
  18: "Bag",
  19: "Tabard",
  20: "Chest",
  21: "Main Hand",
  22: "Off Hand",
  23: "Held In Off-hand",
  24: "Ammo",
  25: "Thrown",
  26: "Ranged",
  28: "Relic",
};

const SHARED_COOLDOWN_MS = 3000;

/** ItemEffect.TriggerType → tooltip prefix. 0 use, 1 on equip, 2 chance on hit, 5 no-delay use, 6 learn (recipes). */
function effectTrigger(triggerType: number): ItemEffectTrigger {
  switch (triggerType) {
    case 0:
    case 5:
    case 6:
      return "use";
    case 1:
      return "equip";
    case 2:
      return "proc";
    default:
      return "other";
  }
}

export function buildItemDetails(t: ImportTables, build: string): ItemDetailsFile {
  const generatedAt = new Date().toISOString();
  const byId = (rows: Row[], col = "ID") => {
    const m = new Map<number, Row>();
    for (const r of rows) m.set(int(pick(r, col)), r);
    return m;
  };
  const groupBy = (rows: Row[], col: string) => {
    const m = new Map<number, Row[]>();
    for (const r of rows) {
      const k = int(pick(r, col));
      const list = m.get(k);
      if (list) list.push(r);
      else m.set(k, [r]);
    }
    return m;
  };

  const classNames = new Map<number, string>();
  for (const r of t.ItemClass) classNames.set(int(pick(r, "ClassID")), pick(r, "ClassName_lang", "ClassName") ?? "");
  const subclassNames = new Map<string, string>();
  for (const r of t.ItemSubClass) {
    subclassNames.set(`${int(pick(r, "ClassID"))}:${int(pick(r, "SubClassID"))}`, pick(r, "DisplayName_lang", "DisplayName") ?? "");
  }
  const itemRows = byId(t.Item);
  const skillNames = new Map<number, string>();
  for (const r of t.SkillLine) skillNames.set(int(pick(r, "ID")), pick(r, "DisplayName_lang", "DisplayName") ?? "");
  const spellDesc = new Map<number, string>();
  for (const r of t.Spell) spellDesc.set(int(pick(r, "ID")), pick(r, "Description_lang", "Description") ?? "");
  const durations = new Map<number, number>();
  for (const r of t.SpellDuration) durations.set(int(pick(r, "ID")), int(pick(r, "Duration")));
  const durationIndex = new Map<number, number>();
  for (const r of t.SpellMisc) durationIndex.set(int(pick(r, "SpellID")), int(pick(r, "DurationIndex")));
  const effectsBySpell = groupBy(t.SpellEffect, "SpellID");
  const itemEffects = byId(t.ItemEffect);
  const effectsByItem = groupBy(t.ItemXItemEffect, "ItemID");

  const contexts = new Map<number, SpellTextContext>();
  const spellContext = (spellId: number): SpellTextContext | null => {
    const cached = contexts.get(spellId);
    if (cached) return cached;
    const rows = effectsBySpell.get(spellId);
    if (!rows && !durationIndex.has(spellId)) return null;
    const points: number[] = [];
    const periods: number[] = [];
    for (const r of rows ?? []) {
      const i = int(pick(r, "EffectIndex"));
      points[i] = Number(pick(r, "EffectBasePointsF", "EffectBasePoints")) || 0;
      periods[i] = int(pick(r, "EffectAuraPeriod"));
    }
    const durIdx = durationIndex.get(spellId);
    const durationMs = durIdx != null ? (durations.get(durIdx) ?? null) : null;
    const ctx: SpellTextContext = { points, periods, durationMs: durationMs && durationMs > 0 ? durationMs : null, lookup: spellContext, describe, name };
    contexts.set(spellId, ctx);
    return ctx;
  };
  const describe = (spellId: number) => spellDesc.get(spellId) || null;
  const spellNameById = new Map<number, string>();
  for (const r of t.SpellName) spellNameById.set(int(pick(r, "ID")), pick(r, "Name_lang", "Name") ?? "");
  const name = (spellId: number) => spellNameById.get(spellId) || null;
  const emptyContext: SpellTextContext = { points: [], periods: [], durationMs: null, lookup: spellContext, describe, name };

  const items: Record<string, ItemDetails> = {};
  for (const r of itemSourceRows(t)) {
    const id = int(pick(r, "ID"));
    const name = pick(r, "Display_lang", "Display", "Name_lang")!;
    const item = itemRows.get(id);
    const classId = item ? int(pick(item, "ClassID")) : null;
    const subclassId = item ? int(pick(item, "SubclassID", "SubClassID")) : null;
    const invType = item ? int(pick(item, "InventoryType")) : 0;
    const skillId = int(pick(r, "RequiredSkill"));
    const skillRank = int(pick(r, "RequiredSkillRank"));

    const effects: ItemEffectLine[] = [];
    for (const link of effectsByItem.get(id) ?? []) {
      const eff = itemEffects.get(int(pick(link, "ItemEffectID")));
      if (!eff) continue;
      const spellId = int(pick(eff, "SpellID"));
      const template = spellDesc.get(spellId);
      if (!template) continue;
      const ctx = spellContext(spellId) ?? emptyContext;
      let text = renderSpellText(template, ctx);
      if (!text) continue;
      // Potions and similar share a category cooldown; the per-spell one is often 0 or -1.
      // Elixirs and flasks only carry the 3 s shared cooldown, which is noise in a tooltip.
      const cooldown = Math.max(int(pick(eff, "CoolDownMSec")), int(pick(eff, "CategoryCoolDownMSec")));
      if (cooldown > SHARED_COOLDOWN_MS) text += ` (${formatDuration(cooldown)} cooldown)`;
      effects.push({ trigger: effectTrigger(int(pick(eff, "TriggerType"))), text });
    }

    items[id] = {
      id,
      name,
      quality: int(pick(r, "OverallQualityID", "Quality")),
      itemLevel: int(pick(r, "ItemLevel")),
      requiredLevel: int(pick(r, "RequiredLevel")),
      bonding: int(pick(r, "Bonding")),
      stackable: Math.max(1, int(pick(r, "Stackable"))),
      className: classId != null ? (classNames.get(classId) ?? null) : null,
      subclassName: classId != null && subclassId != null ? (subclassNames.get(`${classId}:${subclassId}`) || null) : null,
      inventoryType: INVENTORY_TYPE[invType] ?? null,
      description: renderSpellText(pick(r, "Description_lang", "Description") ?? "", emptyContext) || null,
      requiredSkill: skillId > 0 ? { id: skillId, name: skillNames.get(skillId) ?? `Skill ${skillId}`, rank: skillRank } : null,
      effects,
      sellPrice: int(pick(r, "SellPrice")),
      buyPrice: int(pick(r, "BuyPrice")),
      vendorStack: Math.max(1, int(pick(r, "VendorStackCount"))),
    };
  }
  return { build, generatedAt, items };
}

export async function importRecipes(log: Logger = console.log): Promise<RecipeData> {
  const build = await resolveBuild(log);
  const tables = {} as ImportTables;
  for (const table of TABLES) tables[table] = await loadTable(table, build, log);
  const eraBuild = await resolveEraBuild(log);
  if (eraBuild) {
    tables.ItemSparseFallback = await loadTable("ItemSparse", eraBuild, log);
    const have = new Set(tables.ItemSparse.map((r) => pick(r, "ID")));
    log(`fallback names: ${tables.ItemSparseFallback.filter((r) => !have.has(pick(r, "ID"))).length.toLocaleString("en-US")} items not in the Forever table`);
  }
  const { recipes, items } = buildRecipeData(tables, build);
  await writeJson(paths.recipes, recipes);
  await writeJson(paths.items, items);
  const details = buildItemDetails(tables, build);
  await writeJson(paths.itemDetails, details);
  log(`item-details: ${Object.keys(details.items).length.toLocaleString("en-US")} items with tooltip data`);
  log(
    `Done: ${recipes.recipes.length.toLocaleString("en-US")} recipes in ${recipes.professions.length} professions, ${items.items.length.toLocaleString("en-US")} items (build ${build}).`,
  );
  return recipes;
}
