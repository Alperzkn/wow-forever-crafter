import { computeRecipeProfit, reagentUnitPrice, type ProfitOptions } from "./profit.ts";
import type { AnalysisRequest, Copper, PriceEntry, Profile, ProfileBucket, Recipe, RecipeTiming, SeriesPoint, TimeWindow, Verdict } from "./types.ts";

/**
 * Descriptive statistics over recorded prices. Everything here is pure: the server
 * fills the arrays from SQLite, the UI only displays the results.
 * Times are unix seconds; buckets are UTC (the UI relabels to local time).
 */

export const TYPICAL_WINDOW = 30;
export const TYPICAL_MIN = 7;
export const WEEKDAY_MIN_SAMPLES = 2;
export const WEEKDAY_NEED_DAYS = 14;
export const HOUR_NEED_DAYS = 7;

export interface TimedValue {
  /** unix seconds */
  t: number;
  value: number;
  qty?: number;
}

/** Middle value; even count → rounded mean of the two middles; empty → null. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Median of the last 30 daily p10 values; null with fewer than 7. */
export function typicalPrice(dailyP10: number[]): number | null {
  const recent = dailyP10.slice(-TYPICAL_WINDOW);
  return recent.length < TYPICAL_MIN ? null : median(recent);
}

/** 0–100: share of values below `now`, counting equal values as half. */
export function percentileRank(now: number, values: number[]): number {
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v < now) below++;
    else if (v === now) equal++;
  }
  return ((below + 0.5 * equal) / values.length) * 100;
}

/** Cheap: rank ≤ 25 % and ≤ 0.9 × typical. Expensive: rank ≥ 75 % and ≥ 1.1 × typical. Null while learning. */
export function verdict(now: number, dailyP10: number[]): { verdict: Verdict; rank: number; typical: number } | null {
  const recent = dailyP10.slice(-TYPICAL_WINDOW);
  const typical = typicalPrice(recent);
  if (typical == null) return null;
  const rank = percentileRank(now, recent);
  let v: Verdict = "normal";
  if (rank <= 25 && now <= 0.9 * typical) v = "cheap";
  else if (rank >= 75 && now >= 1.1 * typical) v = "expensive";
  return { verdict: v, rank, typical };
}

const dayIndex = (t: number) => Math.floor(t / 86400);

function profile(points: TimedValue[], size: number, bucketOf: (t: number) => number, ready: (buckets: ProfileBucket[], days: number) => boolean, needDays: number): Profile {
  const groups: TimedValue[][] = Array.from({ length: size }, () => []);
  const days = new Set<number>();
  for (const p of points) {
    groups[bucketOf(p.t)].push(p);
    days.add(dayIndex(p.t));
  }
  const overall = points.length ? mean(points.map((p) => p.value)) : 0;
  const buckets: ProfileBucket[] = groups.map((g, index) => {
    const qtys = g.filter((p) => p.qty != null).map((p) => p.qty as number);
    return {
      index,
      pct: g.length && overall ? (mean(g.map((p) => p.value)) / overall - 1) * 100 : null,
      samples: g.length,
      qty: qtys.length ? mean(qtys) : null,
    };
  });
  return { ready: ready(buckets, days.size), days: days.size, needDays, buckets };
}

/** Per UTC weekday (0 = Sunday): mean vs overall mean. Ready when every weekday has ≥ 2 samples. */
export function weekdayProfile(points: TimedValue[]): Profile {
  return profile(points, 7, (t) => new Date(t * 1000).getUTCDay(), (b) => b.every((x) => x.samples >= WEEKDAY_MIN_SAMPLES), WEEKDAY_NEED_DAYS);
}

/** Per UTC hour: mean vs overall mean and mean quantity. Ready with ≥ 7 distinct days of points. */
export function hourProfile(points: TimedValue[]): Profile {
  return profile(points, 24, (t) => Math.floor(t / 3600) % 24, (_, days) => days >= HOUR_NEED_DAYS, HOUR_NEED_DAYS);
}

/**
 * Units gone per day: the sum of quantity drops between consecutive points over the span covered.
 * An upper bound (expired and cancelled auctions count too). Null with < 2 points or a span under an hour.
 */
export function turnover(points: { t: number; qty: number }[]): number | null {
  if (points.length < 2) return null;
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const span = sorted[sorted.length - 1].t - sorted[0].t;
  if (span < 3600) return null;
  let gone = 0;
  for (let i = 1; i < sorted.length; i++) gone += Math.max(0, sorted[i - 1].qty - sorted[i].qty);
  return gone / (span / 86400);
}

// ---------------------------------------------------------------------------
// Recipes

/**
 * Start index of the best `width` adjacent buckets (wrapping). Windows that contain a missing bucket are skipped;
 * null when no complete window exists. Ties → lowest index.
 */
export function bestWindow(means: (number | null)[], width: number, mode: "low" | "high"): number | null {
  const n = means.length;
  let best: number | null = null;
  let bestSum = 0;
  for (let start = 0; start < n; start++) {
    let sum = 0;
    let complete = true;
    for (let k = 0; k < width; k++) {
      const m = means[(start + k) % n];
      if (m == null) {
        complete = false;
        break;
      }
      sum += m;
    }
    if (!complete) continue;
    if (best == null || (mode === "low" ? sum < bestSum : sum > bestSum)) {
      best = start;
      bestSum = sum;
    }
  }
  return best;
}

/** Weekday with the lowest (or highest) mean value; null until every weekday has 2 samples. */
export function bestWeekday(points: TimedValue[], mode: "low" | "high"): { index: number | null; ready: boolean } {
  const p = weekdayProfile(points);
  if (!p.ready) return { index: null, ready: false };
  let best = 0;
  for (let i = 1; i < 7; i++) {
    const a = p.buckets[i].pct as number;
    const b = p.buckets[best].pct as number;
    if (mode === "low" ? a < b : a > b) best = i;
  }
  return { index: best, ready: true };
}

export function toOpts(req: AnalysisRequest): ProfitOptions {
  return { basis: req.basis, ahCutPct: req.cut, vendorPrices: req.vendor };
}

/** Materials cost, product value and profit per time bucket, with the same math as the Crafting page. */
export function recipeSeries(recipe: Recipe, buckets: { t: number; prices: Record<string, PriceEntry> }[], opts: ProfitOptions): SeriesPoint[] {
  return buckets.map(({ t, prices }) => {
    const p = computeRecipeProfit(recipe, prices, opts);
    return { t, cost: p.cost, product: p.revenue, profit: p.profit };
  });
}

/**
 * Per UTC hour: materials cost (Σ count × unit from the item's hourly mean, vendor rule applied) and
 * product value after the cut. Null where a reagent has neither price or the product has no mean.
 */
export function recipeHourProfiles(recipe: Recipe, means: Map<number, (number | null)[]>, opts: ProfitOptions): { cost: (number | null)[]; product: (number | null)[] } {
  const cut = Math.min(Math.max(opts.ahCutPct, 0), 100) / 100;
  const entry = (m: number): PriceEntry => ({ min: m, p10: m, median: m, quantity: 0, listings: 0, market: m, trend: null });
  const cost: (number | null)[] = [];
  const product: (number | null)[] = [];
  for (let h = 0; h < 24; h++) {
    let sum: number | null = 0;
    for (const r of recipe.reagents) {
      const m = means.get(r.itemId)?.[h];
      const prices: Record<string, PriceEntry> = m != null ? { [r.itemId]: entry(m) } : {};
      const { unit } = reagentUnitPrice(r.itemId, prices, opts);
      if (unit == null) {
        sum = null;
        break;
      }
      sum += unit * r.count;
    }
    cost.push(sum == null ? null : Math.round(sum));
    const pm = recipe.productId != null ? means.get(recipe.productId)?.[h] : null;
    product.push(pm == null ? null : Math.round(pm * recipe.productCount * (1 - cut)));
  }
  return { cost, product };
}

const typicalOf = (values: (number | null)[]): Copper | null => {
  const present = values.filter((v): v is number => v != null);
  return present.length < TYPICAL_MIN ? null : median(present);
};

export function recipeTiming(input: {
  spellId: number;
  now: { cost: Copper | null; product: Copper | null; profit: Copper | null };
  series: SeriesPoint[];
  hourCost: (number | null)[];
  hourProduct: (number | null)[];
  hourDays: number;
}): RecipeTiming {
  const { series } = input;
  const daily = (pick: (p: SeriesPoint) => number | null): TimedValue[] =>
    series.flatMap((p) => {
      const v = pick(p);
      return v == null ? [] : [{ t: Math.floor(p.t / 1000), value: v }];
    });
  // hourReady says the data is sufficient; `hour` can still be null for an item too sparse to have 3 adjacent hours
  const window = (weekday: { index: number | null; ready: boolean }, hour: number | null): TimeWindow => ({
    weekday: weekday.index,
    hour,
    weekdayReady: weekday.ready,
    hourReady: input.hourDays >= HOUR_NEED_DAYS,
  });
  return {
    spellId: input.spellId,
    costNow: input.now.cost,
    costTypical: typicalOf(series.map((p) => p.cost)),
    productNow: input.now.product,
    productTypical: typicalOf(series.map((p) => p.product)),
    profitNow: input.now.profit,
    profitTypical: typicalOf(series.map((p) => p.profit)),
    buy: window(bestWeekday(daily((p) => p.cost), "low"), bestWindow(input.hourCost, 3, "low")),
    sell: window(bestWeekday(daily((p) => p.product), "high"), bestWindow(input.hourProduct, 3, "high")),
    series,
  };
}

/** Recipes whose profit now beats typical by at least 1 g and 20 %, largest gain first. */
export function opportunities(rows: { spellId: number; profitNow: Copper | null; profitTypical: Copper | null }[]): { spellId: number; diff: Copper }[] {
  const out: { spellId: number; diff: Copper }[] = [];
  for (const r of rows) {
    if (r.profitNow == null || r.profitTypical == null) continue;
    const diff = r.profitNow - r.profitTypical;
    if (diff >= Math.max(10_000, 0.2 * r.profitTypical)) out.push({ spellId: r.spellId, diff });
  }
  return out.sort((a, b) => b.diff - a.diff);
}
