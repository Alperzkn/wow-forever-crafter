import path from "node:path";
import type { HistoryPoint, ItemStats, PriceEntry } from "../../shared/types.ts";
import { paths } from "../config.ts";
import { readJson, writeJson } from "./files.ts";

/**
 * Price history per auction house, kept compact:
 *  - hourly: one point per snapshot for the last HOURLY_KEEP_HOURS
 *  - daily:  one rolled-up point per UTC day for `historyDays`
 * Each point stores, per item, [min, p10, quantity].
 */
type Triple = [number, number, number];

interface HistoryPointFile {
  t: number;
  items: Record<string, Triple>;
}

export interface HouseHistory {
  houseId: number;
  hourly: HistoryPointFile[];
  daily: (HistoryPointFile & { day: string })[];
}

const HOURLY_KEEP_HOURS = 72;
const DAY_MS = 86_400_000;

const fileFor = (houseId: number) => path.join(paths.history, `${houseId}.json`);
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export async function loadHistory(houseId: number): Promise<HouseHistory> {
  return (await readJson<HouseHistory>(fileFor(houseId))) ?? { houseId, hourly: [], daily: [] };
}

export async function saveHistory(h: HouseHistory) {
  await writeJson(fileFor(h.houseId), h);
}

/** Roll the hourly points of one UTC day into a single daily point. */
function rollupDay(points: HistoryPointFile[], day: string): HistoryPointFile & { day: string } {
  const acc = new Map<string, { mins: number[]; p10s: number[]; qtys: number[] }>();
  for (const p of points) {
    for (const [id, [min, p10, qty]] of Object.entries(p.items)) {
      let a = acc.get(id);
      if (!a) acc.set(id, (a = { mins: [], p10s: [], qtys: [] }));
      a.mins.push(min);
      a.p10s.push(p10);
      a.qtys.push(qty);
    }
  }
  const items: Record<string, Triple> = {};
  for (const [id, a] of acc) {
    items[id] = [Math.min(...a.mins), median(a.p10s), Math.round(a.qtys.reduce((s, q) => s + q, 0) / a.qtys.length)];
  }
  return { day, t: Date.parse(`${day}T12:00:00Z`), items };
}

export function addSnapshot(h: HouseHistory, t: number, stats: Record<string, ItemStats>, historyDays: number) {
  const items: Record<string, Triple> = {};
  for (const [id, s] of Object.entries(stats)) items[id] = [s.min, s.p10, s.quantity];
  h.hourly.push({ t, items });
  h.hourly.sort((a, b) => a.t - b.t);

  // Re-roll every day that still has hourly points (today, and yesterday right after midnight)
  const days = new Set(h.hourly.map((p) => dayOf(p.t)));
  for (const day of days) {
    const rolled = rollupDay(
      h.hourly.filter((p) => dayOf(p.t) === day),
      day,
    );
    const i = h.daily.findIndex((d) => d.day === day);
    if (i >= 0) h.daily[i] = rolled;
    else h.daily.push(rolled);
  }
  h.daily.sort((a, b) => a.t - b.t);

  h.hourly = h.hourly.filter((p) => p.t >= t - HOURLY_KEEP_HOURS * 3_600_000);
  h.daily = h.daily.filter((d) => d.t >= t - historyDays * DAY_MS);
}

/**
 * Market value: recency-weighted average of the daily p10 over the last 14 days.
 * Weight 0.85^age, so today counts ~2.5× as much as a week ago.
 */
export function marketValue(h: HouseHistory, itemId: string, now: number): number | null {
  let sum = 0;
  let weights = 0;
  for (const d of h.daily) {
    const v = d.items[itemId];
    if (!v) continue;
    const age = Math.floor((now - d.t) / DAY_MS);
    if (age > 14) continue;
    const w = 0.85 ** Math.max(age, 0);
    sum += v[1] * w;
    weights += w;
  }
  return weights ? Math.round(sum / weights) : null;
}

/** % change of p10 vs. the hourly point closest to 24h ago (must be ≥ 18h old). */
export function trend24h(h: HouseHistory, itemId: string, current: number, now: number): number | null {
  const target = now - DAY_MS;
  let best: HistoryPointFile | null = null;
  for (const p of h.hourly) {
    if (p.t > now - 18 * 3_600_000) continue;
    if (!best || Math.abs(p.t - target) < Math.abs(best.t - target)) best = p;
  }
  const old = best?.items[itemId]?.[1];
  if (!old) return null;
  return ((current - old) / old) * 100;
}

export function withMarket(h: HouseHistory, stats: Record<string, ItemStats>, now: number): Record<string, PriceEntry> {
  const out: Record<string, PriceEntry> = {};
  for (const [id, s] of Object.entries(stats)) {
    out[id] = { ...s, market: marketValue(h, id, now), trend: trend24h(h, id, s.p10, now) };
  }
  return out;
}

export function itemHistory(h: HouseHistory, itemId: string): { hourly: HistoryPoint[]; daily: HistoryPoint[] } {
  const map = (p: HistoryPointFile): HistoryPoint | null => {
    const v = p.items[itemId];
    return v ? { t: p.t, min: v[0], p10: v[1], quantity: v[2] } : null;
  };
  return {
    hourly: h.hourly.map(map).filter((p): p is HistoryPoint => p != null),
    daily: h.daily.map(map).filter((p): p is HistoryPoint => p != null),
  };
}
