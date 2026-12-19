import type { PriceBasis } from "./profit.ts";

/** All money values are copper (1g = 100s = 10,000c). */
export type Copper = number;

export interface ItemInfo {
  id: number;
  name: string;
  quality: number;
  itemLevel: number;
  /** Vendor buy price per VendorStackCount from ItemSparse. Only meaningful if a vendor actually sells it. */
  buyPrice: Copper;
  sellPrice: Copper;
  vendorStack: number;
  /** Icon file name from ManifestInterfaceData, lowercased without extension ("inv_potion_95"); null when unknown */
  icon: string | null;
}

/** Compact on-disk item row: [id, name, quality, itemLevel, buyPrice, sellPrice, vendorStack, icon] (icon absent in files from older imports) */
export type ItemRow = [number, string, number, number, number, number, number, string?];

export interface RecipeReagent {
  itemId: number;
  count: number;
}

export type RecipeKind = "item" | "enchant" | "other";

export interface Recipe {
  spellId: number;
  name: string;
  professionId: number;
  /** Skill needed to learn the recipe (MinSkillLineRank), when known */
  skill: number | null;
  /** Skill at which the recipe turns grey */
  trivialHigh: number | null;
  productId: number | null;
  /** Average number of items created per craft */
  productCount: number;
  reagents: RecipeReagent[];
  kind: RecipeKind;
}

export interface Profession {
  id: number;
  name: string;
  secondary: boolean;
  recipeCount: number;
}

export interface RecipeData {
  build: string;
  generatedAt: string;
  professions: Profession[];
  recipes: Recipe[];
}

export interface ItemsFile {
  build: string;
  generatedAt: string;
  items: ItemRow[];
}

export type ItemEffectTrigger = "use" | "equip" | "proc" | "other";

export interface ItemEffectLine {
  trigger: ItemEffectTrigger;
  /** Rendered spell description, e.g. "Increases run speed by 50% for 15 sec. (2 min cooldown)" */
  text: string;
}

/** Tooltip data for one item, built from the client tables (data/item-details.json). */
export interface ItemDetails {
  id: number;
  name: string;
  quality: number;
  itemLevel: number;
  requiredLevel: number;
  /** ItemSparse.Bonding: 0 none, 1 picked up, 2 equipped, 3 used, 4 quest item */
  bonding: number;
  stackable: number;
  className: string | null;
  subclassName: string | null;
  inventoryType: string | null;
  /** Flavour text or "Teaches you how to craft …" */
  description: string | null;
  requiredSkill: { id: number; name: string; rank: number } | null;
  effects: ItemEffectLine[];
  sellPrice: Copper;
  buyPrice: Copper;
  vendorStack: number;
}

export interface ItemDetailsFile {
  build: string;
  generatedAt: string;
  items: Record<string, ItemDetails>;
}

export interface ItemStats {
  /** Lowest unit buyout */
  min: Copper;
  /** Quantity-weighted 10th percentile unit buyout (robust "buy now" price) */
  p10: Copper;
  /** Quantity-weighted median unit buyout */
  median: Copper;
  /** Total units listed */
  quantity: number;
  /** Number of listings */
  listings: number;
}

export interface PriceEntry extends ItemStats {
  /** Recency-weighted average of daily p10 values (up to 14 days) */
  market: Copper | null;
  /** % change of p10 compared with ~24h ago */
  trend: number | null;
}

export interface PricesResponse {
  houseId: number;
  houseName: string;
  fetchedAt: string | null;
  items: Record<string, PriceEntry>;
}

export interface HistoryPoint {
  /** Milliseconds since the epoch (daily points: noon UTC of the day) */
  t: number;
  min: Copper;
  p10: Copper;
  /** null for points migrated from the old JSON history, and for daily points without one */
  median: Copper | null;
  quantity: number;
  /** null for daily points and migrated hourly points */
  listings: number | null;
}

export type HistoryRange = "24h" | "7d" | "30d" | "1y";
export const HISTORY_RANGES: readonly HistoryRange[] = ["24h", "7d", "30d", "1y"];

/** Size and retention of the SQLite price history. */
export interface DbStatus {
  hourlyRows: number;
  dailyRows: number;
  bytes: number;
  hourlyDays: number;
  dailyDays: number;
}

export type Verdict = "cheap" | "normal" | "expensive";

/** One weekday (0 = Sunday, UTC) or one UTC hour of a profile. */
export interface ProfileBucket {
  index: number;
  /** Mean of the bucket vs the overall mean, in percent; null when the bucket has no samples */
  pct: number | null;
  samples: number;
  /** Mean quantity listed (hour profiles only) */
  qty: number | null;
}

export interface Profile {
  ready: boolean;
  /** Distinct UTC days of data behind the profile */
  days: number;
  needDays: number;
  buckets: ProfileBucket[];
}

/** Best time to act: a UTC weekday (0 = Sunday) and the UTC start hour of a 3-hour window, each with its own readiness. */
export interface TimeWindow {
  weekday: number | null;
  hour: number | null;
  weekdayReady: boolean;
  hourReady: boolean;
}

/** One bucket of a recipe's history: materials cost, product value after the cut, and profit (null when a price is missing). */
export interface SeriesPoint {
  /** milliseconds */
  t: number;
  cost: Copper | null;
  product: Copper | null;
  profit: Copper | null;
}

export interface RecipeTiming {
  spellId: number;
  costNow: Copper | null;
  costTypical: Copper | null;
  productNow: Copper | null;
  productTypical: Copper | null;
  profitNow: Copper | null;
  profitTypical: Copper | null;
  buy: TimeWindow;
  sell: TimeWindow;
  series: SeriesPoint[];
}

/** Body of the analysis POSTs: the browser's pricing settings, so "now" and "typical" use the same inputs. */
export interface AnalysisRequest {
  basis: PriceBasis;
  /** AH cut in percent */
  cut: number;
  /** Per-unit vendor prices by item id */
  vendor: Record<number, Copper>;
  /** Spell ids of the character's known recipes, when a character is loaded */
  knownRecipes?: number[];
}

export interface ItemAnalysis {
  itemId: number;
  now: Copper | null;
  typical: Copper | null;
  verdict: Verdict | null;
  rank: number | null;
  weekday: Profile;
  hour: Profile;
  /** Units gone per day over the last 7 days (upper bound) */
  turnover: number | null;
  /** Daily points behind "typical" (max 30) */
  days: number;
}

export interface MarketRecipeRow {
  spellId: number;
  name: string;
  professionId: number;
  productId: number | null;
  profitNow: Copper;
  profitTypical: Copper;
  diff: Copper;
  /** diff as % of |typical|; null when typical is 0 */
  pct: number | null;
  known: boolean;
}

export interface MarketItemRow {
  itemId: number;
  now: Copper;
  typical: Copper;
  /** now vs typical in percent */
  pct: number;
  /** Up to 5 recipes using (Buy now) or making (Sell now) the item, known first */
  recipes: number[];
  known: boolean;
}

export interface TimingRow {
  spellId: number;
  name: string;
  professionId: number;
  buy: TimeWindow;
  sell: TimeWindow;
  profitNow: Copper | null;
  profitTypical: Copper | null;
  known: boolean;
}

export interface RecipeSummary {
  profitNow: Copper | null;
  profitTypical: Copper | null;
  matsCheap: boolean;
  productHigh: boolean;
}

export interface MarketResponse {
  houseId: number;
  /** Milliseconds of the snapshot the analysis is based on */
  t: number | null;
  craftNow: MarketRecipeRow[];
  buyNow: MarketItemRow[];
  sellNow: MarketItemRow[];
  timing: TimingRow[];
  byRecipe: Record<string, RecipeSummary>;
}

export interface ItemHistoryResponse {
  itemId: number;
  range: HistoryRange;
  points: HistoryPoint[];
}

export interface HistoryResponse {
  itemId: number;
  hourly: HistoryPoint[];
  daily: HistoryPoint[];
}

export interface HouseInfo {
  id: number;
  name: string;
  key?: string;
  faction: "Alliance" | "Horde" | "Neutral" | "Unknown";
}

export interface TrackedHouseStatus {
  id: number;
  name: string;
  fetchedAt: string | null;
  itemCount: number;
  error: string | null;
}

export interface StatusResponse {
  configured: boolean;
  region: string;
  rulesetId: number;
  refreshMinutes: number;
  refreshing: boolean;
  nextRefreshAt: string | null;
  recipes: { build: string; generatedAt: string; recipeCount: number; itemCount: number } | null;
  importing: boolean;
  importLog: string[];
  tracked: TrackedHouseStatus[];
  addon: AddonStatus;
  db: DbStatus;
}

export interface CharacterProfession {
  id: number;
  name: string;
  skill: number | null;
  maxSkill: number | null;
  knownRecipes: { id: number; name: string }[];
}

export interface CharacterProfessionsResponse {
  name: string;
  surname: string;
  professions: CharacterProfession[];
}

/** State of the in-game addon export (Data.lua written into WoW's AddOns folder). */
export interface AddonStatus {
  /** False when no AddOns folder is configured or found */
  enabled: boolean;
  dir: string | null;
  lastWrittenAt: string | null;
  houseId: number | null;
  error: string | null;
}
