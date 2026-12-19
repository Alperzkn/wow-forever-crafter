import type { DatabaseSync } from "node:sqlite";
import {
  hourProfile,
  opportunities,
  recipeHourProfiles,
  recipeSeries,
  recipeTiming,
  toOpts,
  turnover,
  typicalPrice,
  verdict as verdictOf,
  weekdayProfile,
  type TimedValue,
} from "../../shared/analysis.ts";
import { computeRecipeProfit } from "../../shared/profit.ts";
import type {
  AnalysisRequest,
  ItemAnalysis,
  MarketItemRow,
  MarketRecipeRow,
  MarketResponse,
  PriceEntry,
  Recipe,
  RecipeSummary,
  RecipeTiming,
  TimingRow,
  Verdict,
} from "../../shared/types.ts";
import { dayOf, latestSnapshotT, onInvalidate } from "./price-store.ts";

/**
 * Fills the pure functions of shared/analysis.ts from SQLite.
 * Daily window: the 30 most recent UTC days including today (`day > dayOf(now − 30 d)`).
 * Hourly window (hour profiles and hour windows): the last 7 days, as the spec says; it is also what keeps the grouped
 * query affordable (≈ 1.3 M rows at 7,600 items instead of 5.5 M).
 */
const DAY = 86_400;
const HOURLY_WINDOW_DAYS = 7;
const BASES = new Set(["min", "p10", "market"]);

export function parseAnalysisRequest(body: unknown): AnalysisRequest | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.basis !== "string" || !BASES.has(b.basis)) return null;
  if (typeof b.cut !== "number" || !Number.isFinite(b.cut) || b.cut < 0 || b.cut > 100) return null;
  if (!b.vendor || typeof b.vendor !== "object" || Array.isArray(b.vendor)) return null;
  const vendor: Record<number, number> = {};
  for (const [k, v] of Object.entries(b.vendor as Record<string, unknown>)) {
    const id = Number(k);
    if (!Number.isInteger(id) || typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
    vendor[id] = v;
  }
  const out: AnalysisRequest = { basis: b.basis as AnalysisRequest["basis"], cut: b.cut, vendor };
  if (b.knownRecipes !== undefined) {
    if (!Array.isArray(b.knownRecipes) || !b.knownRecipes.every((x) => Number.isInteger(x))) return null;
    out.knownRecipes = b.knownRecipes as number[];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Queries

const noonMs = (day: string) => Date.parse(`${day}T12:00:00Z`);
const dayBound = (nowSec: number) => dayOf(nowSec - 30 * DAY);
const placeholders = (ids: number[]) => ids.map(() => "?").join(",");

interface DailyRow {
  item: number;
  day: string;
  min: number;
  p10: number;
  median: number | null;
  qty: number;
}

/** Daily buckets of the last 30 days: day → prices of every (or the given) item. */
function dailyBuckets(db: DatabaseSync, house: number, nowSec: number, items?: number[]): { t: number; prices: Record<string, PriceEntry> }[] {
  const filter = items ? ` AND item IN (${placeholders(items)})` : "";
  const rows = db
    .prepare(`SELECT item, day, min, p10, median, qty FROM daily WHERE house = ? AND day > ?${filter} ORDER BY day`)
    .all(house, dayBound(nowSec), ...(items ?? [])) as unknown as DailyRow[];
  const byDay = new Map<string, Record<string, PriceEntry>>();
  for (const r of rows) {
    let prices = byDay.get(r.day);
    if (!prices) byDay.set(r.day, (prices = {}));
    prices[r.item] = { min: r.min, p10: r.p10, median: r.median ?? r.p10, quantity: r.qty, listings: 0, market: null, trend: null };
  }
  return [...byDay.entries()].map(([day, prices]) => ({ t: noonMs(day), prices }));
}

/** Mean p10 per item and UTC hour over the last 7 days, plus the number of distinct days covered. */
function hourlyMeans(db: DatabaseSync, house: number, nowSec: number, items?: number[]): { means: Map<number, (number | null)[]>; days: number } {
  const from = nowSec - HOURLY_WINDOW_DAYS * DAY;
  const filter = items ? ` AND item IN (${placeholders(items)})` : "";
  const rows = db
    .prepare(`SELECT item, (t / 3600) % 24 AS h, AVG(p10) AS m FROM hourly WHERE house = ? AND t >= ?${filter} GROUP BY item, h`)
    .all(house, from, ...(items ?? [])) as unknown as { item: number; h: number; m: number }[];
  const means = new Map<number, (number | null)[]>();
  for (const r of rows) {
    let arr = means.get(r.item);
    if (!arr) means.set(r.item, (arr = Array<number | null>(24).fill(null)));
    arr[r.h] = r.m;
  }
  const filterDays = items ? ` AND item IN (${placeholders(items)})` : "";
  const days = (
    db.prepare(`SELECT COUNT(DISTINCT t / 86400) AS n FROM hourly WHERE house = ? AND t >= ?${filterDays}`).get(house, from, ...(items ?? [])) as { n: number }
  ).n;
  return { means, days };
}

/** Everything the market computation reads from the database, cached per (house, latest snapshot). */
export interface SnapshotContext {
  latestT: number | null;
  buckets: { t: number; prices: Record<string, PriceEntry> }[];
  means: Map<number, (number | null)[]>;
  hourDays: number;
}
const contextCache = new Map<number, SnapshotContext>();

export function snapshotContext(db: DatabaseSync, house: number, nowSec: number): SnapshotContext {
  const latestT = latestSnapshotT(db, house);
  const cached = contextCache.get(house);
  if (cached && cached.latestT === latestT) return cached;
  const { means, days } = hourlyMeans(db, house, nowSec);
  const ctx: SnapshotContext = { latestT, buckets: dailyBuckets(db, house, nowSec), means, hourDays: days };
  contextCache.set(house, ctx);
  return ctx;
}

function hourlyPointsOf(db: DatabaseSync, house: number, item: number, fromSec: number): TimedValue[] {
  const rows = db
    .prepare("SELECT t, p10, qty FROM hourly WHERE house = ? AND item = ? AND t >= ? ORDER BY t")
    .all(house, item, fromSec) as unknown as { t: number; p10: number; qty: number }[];
  return rows.map((r) => ({ t: r.t, value: r.p10, qty: r.qty }));
}

// ---------------------------------------------------------------------------
// Item analysis

export function itemAnalysis(db: DatabaseSync, house: number, item: number, now: PriceEntry | undefined, nowSec: number): ItemAnalysis {
  const daily = db
    .prepare("SELECT day, p10 FROM daily WHERE house = ? AND item = ? AND day > ? ORDER BY day")
    .all(house, item, dayBound(nowSec)) as unknown as { day: string; p10: number }[];
  const dailyP10 = daily.map((d) => d.p10);
  const v = now ? verdictOf(now.p10, dailyP10) : null;
  const hourly = hourlyPointsOf(db, house, item, nowSec - HOURLY_WINDOW_DAYS * DAY);
  return {
    itemId: item,
    now: now?.p10 ?? null,
    typical: typicalPrice(dailyP10),
    verdict: v?.verdict ?? null,
    rank: v?.rank ?? null,
    weekday: weekdayProfile(daily.map((d) => ({ t: noonMs(d.day) / 1000, value: d.p10 }))),
    hour: hourProfile(hourly),
    turnover: turnover(hourly.map((p) => ({ t: p.t, qty: p.qty ?? 0 }))),
    days: daily.length,
  };
}

// ---------------------------------------------------------------------------
// Recipe timing and market

function recipeItems(recipe: Recipe): number[] {
  const ids = recipe.reagents.map((r) => r.itemId);
  if (recipe.productId != null) ids.push(recipe.productId);
  return [...new Set(ids)];
}

function timingOf(recipe: Recipe, req: AnalysisRequest, snapshot: Record<string, PriceEntry>, buckets: { t: number; prices: Record<string, PriceEntry> }[], means: Map<number, (number | null)[]>, hourDays: number): RecipeTiming {
  const opts = toOpts(req);
  const now = computeRecipeProfit(recipe, snapshot, opts);
  const { cost, product } = recipeHourProfiles(recipe, means, opts);
  return recipeTiming({
    spellId: recipe.spellId,
    now: { cost: now.cost, product: now.revenue, profit: now.profit },
    series: recipeSeries(recipe, buckets, opts),
    hourCost: cost,
    hourProduct: product,
    hourDays,
  });
}

export function recipeTimingFor(db: DatabaseSync, house: number, recipe: Recipe, req: AnalysisRequest, snapshot: Record<string, PriceEntry>, nowSec: number): RecipeTiming {
  const items = recipeItems(recipe);
  const { means, days } = hourlyMeans(db, house, nowSec, items);
  return timingOf(recipe, req, snapshot, dailyBuckets(db, house, nowSec, items), means, days);
}

const stableJson = (req: AnalysisRequest) =>
  JSON.stringify({
    basis: req.basis,
    cut: req.cut,
    vendor: Object.keys(req.vendor)
      .map(Number)
      .sort((a, b) => a - b)
      .map((k) => [k, req.vendor[k]]),
    known: req.knownRecipes ? [...req.knownRecipes].sort((a, b) => a - b) : null,
  });

const MARKET_CACHE_MAX = 8;
const marketCache = new Map<string, MarketResponse>();
export function invalidateAnalysisCache() {
  marketCache.clear();
  contextCache.clear();
}
onInvalidate(invalidateAnalysisCache);

export function marketFor(db: DatabaseSync, house: number, recipes: Recipe[], req: AnalysisRequest, snapshot: Record<string, PriceEntry>, nowSec: number): MarketResponse {
  const ctx = snapshotContext(db, house, nowSec);
  const latest = ctx.latestT;
  const key = `${house}:${latest ?? 0}:${stableJson(req)}`;
  const cached = marketCache.get(key);
  if (cached) return cached;

  const { buckets, means, hourDays: days } = ctx;
  const known = new Set(req.knownRecipes ?? []);

  // Verdict per item: today's p10 against the item's daily p10 series
  const dailyByItem = new Map<number, number[]>();
  for (const b of buckets) for (const [id, e] of Object.entries(b.prices)) {
    const item = Number(id);
    let arr = dailyByItem.get(item);
    if (!arr) dailyByItem.set(item, (arr = []));
    arr.push(e.p10);
  }
  const verdicts = new Map<number, { verdict: Verdict; typical: number; now: number }>();
  for (const [item, series] of dailyByItem) {
    const e = snapshot[item];
    if (!e) continue;
    const v = verdictOf(e.p10, series);
    if (v) verdicts.set(item, { verdict: v.verdict, typical: v.typical, now: e.p10 });
  }

  const timings = recipes.map((r) => ({ recipe: r, timing: timingOf(r, req, snapshot, buckets, means, days) }));
  const byRecipe: Record<string, RecipeSummary> = {};
  const timing: TimingRow[] = [];
  const usedBy = new Map<number, number[]>();
  const madeBy = new Map<number, number[]>();
  const push = (m: Map<number, number[]>, item: number, spellId: number) => {
    const list = m.get(item) ?? [];
    list.push(spellId);
    m.set(item, list);
  };
  for (const { recipe, timing: t } of timings) {
    byRecipe[recipe.spellId] = {
      profitNow: t.profitNow,
      profitTypical: t.profitTypical,
      matsCheap: recipe.reagents.some((g) => verdicts.get(g.itemId)?.verdict === "cheap"),
      productHigh: recipe.productId != null && verdicts.get(recipe.productId)?.verdict === "expensive",
    };
    for (const g of recipe.reagents) push(usedBy, g.itemId, recipe.spellId);
    if (recipe.productId != null) push(madeBy, recipe.productId, recipe.spellId);
    if (t.profitNow != null || t.profitTypical != null) {
      timing.push({ spellId: recipe.spellId, name: recipe.name, professionId: recipe.professionId, buy: t.buy, sell: t.sell, profitNow: t.profitNow, profitTypical: t.profitTypical, known: known.has(recipe.spellId) });
    }
  }

  const bySpell = new Map(timings.map((x) => [x.recipe.spellId, x]));
  const craftNow: MarketRecipeRow[] = opportunities(timings.map((x) => ({ spellId: x.recipe.spellId, profitNow: x.timing.profitNow, profitTypical: x.timing.profitTypical }))).map(({ spellId, diff }) => {
    const { recipe, timing: t } = bySpell.get(spellId)!;
    const typical = t.profitTypical as number;
    return {
      spellId,
      name: recipe.name,
      professionId: recipe.professionId,
      productId: recipe.productId,
      profitNow: t.profitNow as number,
      profitTypical: typical,
      diff,
      pct: typical ? (diff / Math.abs(typical)) * 100 : null,
      known: known.has(spellId),
    };
  });

  const itemRows = (which: Verdict, index: Map<number, number[]>): MarketItemRow[] => {
    const rows: MarketItemRow[] = [];
    for (const [item, v] of verdicts) {
      if (v.verdict !== which) continue;
      const spells = index.get(item);
      if (!spells?.length) continue;
      const sorted = [...spells].sort((a, b) => Number(known.has(b)) - Number(known.has(a)));
      rows.push({ itemId: item, now: v.now, typical: v.typical, pct: ((v.now - v.typical) / v.typical) * 100, recipes: sorted.slice(0, 5), known: sorted.some((s) => known.has(s)) });
    }
    return rows;
  };
  const buyNow = itemRows("cheap", usedBy).sort((a, b) => Number(b.known) - Number(a.known) || a.pct - b.pct);
  const sellNow = itemRows("expensive", madeBy).sort((a, b) => b.pct - a.pct);

  const out: MarketResponse = { houseId: house, t: latest == null ? null : latest * 1000, craftNow, buyNow, sellNow, timing, byRecipe };
  if (marketCache.size >= MARKET_CACHE_MAX) marketCache.delete(marketCache.keys().next().value as string);
  marketCache.set(key, out);
  return out;
}

