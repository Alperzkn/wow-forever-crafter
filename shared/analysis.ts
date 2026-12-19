import type { Profile, ProfileBucket, Verdict } from "./types.ts";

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
