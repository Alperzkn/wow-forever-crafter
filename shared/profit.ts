import type { Copper, ItemInfo, PriceEntry, Recipe } from "./types.ts";

export type PriceBasis = "min" | "p10" | "market";

export interface ProfitOptions {
  /** Which AH statistic to use for buying reagents and for selling the product */
  basis: PriceBasis;
  /** Auction house cut taken from the sale, in percent */
  ahCutPct: number;
  /**
   * Vendor buy price per single unit, for items you can buy from a vendor.
   * Used instead of the AH price whenever it is cheaper (or the AH has none).
   */
  vendorPrices: Record<number, Copper>;
}

export type PriceSource = "ah" | "vendor" | "missing";

export interface ReagentLine {
  itemId: number;
  count: number;
  unit: Copper | null;
  total: Copper | null;
  source: PriceSource;
}

export interface RecipeProfit {
  recipe: Recipe;
  reagents: ReagentLine[];
  /** Total reagent cost for one craft. null if any reagent has no price. */
  cost: Copper | null;
  /** Cost with missing reagents counted as 0 (lower bound) */
  partialCost: Copper;
  missingReagents: number;
  /** Product unit price on the AH (basis) */
  sellUnit: Copper | null;
  /** Net revenue for one craft after the AH cut (sellUnit × productCount × (1 − cut)) */
  revenue: Copper | null;
  profit: Copper | null;
  /** profit / cost */
  margin: number | null;
  productListings: number;
  productQuantity: number;
  /** What the product sells to a vendor for (floor value) */
  vendorSell: Copper | null;
}

export function priceFromEntry(entry: PriceEntry | undefined, basis: PriceBasis): Copper | null {
  if (!entry) return null;
  if (basis === "market") return entry.market ?? entry.p10 ?? null;
  const v = entry[basis];
  return v > 0 ? v : null;
}

export function reagentUnitPrice(
  itemId: number,
  prices: Record<string, PriceEntry>,
  opts: ProfitOptions,
): { unit: Copper | null; source: PriceSource } {
  const ah = priceFromEntry(prices[itemId], opts.basis);
  const vendor = opts.vendorPrices[itemId];
  const hasVendor = vendor != null && vendor > 0;
  if (hasVendor && (ah == null || vendor <= ah)) return { unit: vendor, source: "vendor" };
  if (ah != null) return { unit: ah, source: "ah" };
  return { unit: null, source: "missing" };
}

export function computeRecipeProfit(
  recipe: Recipe,
  prices: Record<string, PriceEntry>,
  opts: ProfitOptions,
  items?: Map<number, ItemInfo>,
): RecipeProfit {
  let cost = 0;
  let missing = 0;
  const reagents: ReagentLine[] = recipe.reagents.map((r) => {
    const { unit, source } = reagentUnitPrice(r.itemId, prices, opts);
    const total = unit == null ? null : unit * r.count;
    if (total == null) missing++;
    else cost += total;
    return { itemId: r.itemId, count: r.count, unit, total, source };
  });

  const productEntry = recipe.productId != null ? prices[recipe.productId] : undefined;
  const sellUnit = recipe.productId != null ? priceFromEntry(productEntry, opts.basis) : null;
  const cut = Math.min(Math.max(opts.ahCutPct, 0), 100) / 100;
  const revenue = sellUnit == null ? null : Math.round(sellUnit * recipe.productCount * (1 - cut));
  const fullCost = missing ? null : cost;
  const profit = revenue != null && fullCost != null ? revenue - fullCost : null;
  const margin = profit != null && fullCost ? profit / fullCost : null;
  const product = recipe.productId != null ? items?.get(recipe.productId) : undefined;

  return {
    recipe,
    reagents,
    cost: fullCost,
    partialCost: cost,
    missingReagents: missing,
    sellUnit,
    revenue,
    profit,
    margin,
    productListings: productEntry?.listings ?? 0,
    productQuantity: productEntry?.quantity ?? 0,
    vendorSell: product && product.sellPrice > 0 ? product.sellPrice * recipe.productCount : null,
  };
}

export interface ShoppingLine {
  itemId: number;
  count: number;
  unit: Copper | null;
  total: Copper | null;
  source: PriceSource;
}

/** Sum the reagents for a list of crafts. */
export function aggregateReagents(
  crafts: { recipe: Recipe; times: number }[],
  prices: Record<string, PriceEntry>,
  opts: ProfitOptions,
): ShoppingLine[] {
  const counts = new Map<number, number>();
  for (const { recipe, times } of crafts) {
    for (const r of recipe.reagents) counts.set(r.itemId, (counts.get(r.itemId) ?? 0) + r.count * times);
  }
  return [...counts.entries()]
    .map(([itemId, count]) => {
      const { unit, source } = reagentUnitPrice(itemId, prices, opts);
      return { itemId, count, unit, source, total: unit == null ? null : unit * count };
    })
    .sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
}
