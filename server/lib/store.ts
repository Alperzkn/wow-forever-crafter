import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { HouseInfo, ItemStats, PricesResponse, TrackedHouseStatus } from "../../shared/types.ts";
import { config, isConfigured, paths } from "../config.ts";
import { aggregateAuctions } from "./aggregate.ts";
import {
  apiGet,
  type AuctionHouseResponse,
  type AuctionIndexResponse,
  type CommoditiesResponse,
  type RawAuction,
  BlizzardError,
} from "./blizzard.ts";
import { readJson, writeJson } from "./files.ts";
import { openDb } from "./db.ts";
import { migrateJsonHistory, recordSnapshot, withMarket } from "./price-store.ts";

interface Snapshot {
  houseId: number;
  houseName: string;
  fetchedAt: string;
  items: Record<string, ItemStats>;
}

interface PersistedState {
  houses: HouseInfo[];
  housesFetchedAt: string | null;
  tracked: number[];
  errors: Record<string, string | null>;
}

const state: PersistedState = { houses: [], housesFetchedAt: null, tracked: [], errors: {} };
const snapshots = new Map<number, Snapshot>();
let db: DatabaseSync | null = null;
let refreshing = false;
let nextRefreshAt: number | null = null;
let timer: NodeJS.Timeout | null = null;

const snapshotFile = (id: number) => path.join(paths.snapshots, `${id}.json`);

export function guessFaction(name: string): HouseInfo["faction"] {
  const n = name.toLowerCase();
  if (n.includes("alliance")) return "Alliance";
  if (n.includes("horde")) return "Horde";
  if (n.includes("blackwater") || n.includes("neutral") || n.includes("goblin")) return "Neutral";
  return "Unknown";
}

/** The price history database; initStore() must have run. */
export function getDb(): DatabaseSync {
  if (!db) throw new Error("store not initialised");
  return db;
}

/** Import the old JSON history of a house into SQLite, once. */
function migrateHouse(id: number) {
  const result = migrateJsonHistory(getDb(), id, path.join(paths.history, `${id}.json`));
  if (result) console.log(`[history] house ${id}: migrated ${result.hourly} hourly and ${result.daily} daily points from JSON`);
}

export async function initStore() {
  const saved = await readJson<PersistedState>(paths.state);
  if (saved) Object.assign(state, saved);
  db = openDb(paths.db);
  for (const id of state.tracked) {
    const snap = await readJson<Snapshot>(snapshotFile(id));
    if (snap) snapshots.set(id, snap);
    migrateHouse(id);
  }
}

async function persist() {
  await writeJson(paths.state, state);
}

export async function listHouses(force = false): Promise<HouseInfo[]> {
  const fresh = state.housesFetchedAt && Date.now() - Date.parse(state.housesFetchedAt) < 6 * 3_600_000;
  if (!force && fresh && state.houses.length) return state.houses;
  if (!isConfigured()) return state.houses;
  const index = await apiGet<AuctionIndexResponse>(`/data/wow/ruleset/${config.rulesetId}/auctions/`, "dynamic");
  state.houses = (index.auctions ?? [])
    .filter((h) => typeof h.id === "number")
    .map((h) => {
      const name = h.name ?? `Auction House ${h.id}`;
      return { id: h.id, name, faction: guessFaction(name) };
    })
    .sort((a, b) => a.id - b.id);
  state.housesFetchedAt = new Date().toISOString();
  await persist();
  return state.houses;
}

export function houseName(id: number) {
  return state.houses.find((h) => h.id === id)?.name ?? `Auction House ${id}`;
}

export async function setTracked(ids: number[]) {
  state.tracked = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0);
  for (const id of state.tracked) {
    migrateHouse(id);
    if (!snapshots.has(id)) {
      const snap = await readJson<Snapshot>(snapshotFile(id));
      if (snap) snapshots.set(id, snap);
    }
  }
  await persist();
}

/** Houses as last listed from the API (no network). */
export function knownHouses(): HouseInfo[] {
  return state.houses;
}

let afterRefresh: (() => Promise<void>) | null = null;
/** Called once at the end of every refreshTracked run (after persist); errors are logged, never thrown. */
export function setAfterRefresh(cb: (() => Promise<void>) | null) {
  afterRefresh = cb;
}

export function getTracked() {
  return state.tracked;
}

/** Fetch one auction house (item auctions + commodities) and record a snapshot. */
export async function refreshHouse(houseId: number): Promise<Snapshot> {
  const base = `/data/wow/ruleset/${config.rulesetId}/auctions/${houseId}`;
  const all: RawAuction[] = [];

  const house = await apiGet<AuctionHouseResponse>(base, "dynamic");
  // Some houses have no `auctions` field; it may also be a link object instead of a list.
  // No spread here: a busy house has ~68k auctions, too many for function arguments.
  if (Array.isArray(house.auctions)) for (const a of house.auctions) all.push(a);

  try {
    const commodities = await apiGet<CommoditiesResponse>(`${base}/commodities`, "dynamic");
    if (Array.isArray(commodities.auctions)) for (const a of commodities.auctions) all.push(a);
  } catch (err) {
    if (!(err instanceof BlizzardError && err.status === 404)) throw err;
  }

  const now = Date.now();
  const snap: Snapshot = {
    houseId,
    houseName: house.name ?? houseName(houseId),
    fetchedAt: new Date(now).toISOString(),
    items: aggregateAuctions(all),
  };
  snapshots.set(houseId, snap);
  await writeJson(snapshotFile(houseId), snap);

  recordSnapshot(getDb(), houseId, Math.floor(now / 1000), snap.items, { hourlyDays: config.hourlyDays, dailyDays: config.dailyDays });
  return snap;
}

export async function refreshTracked(only?: number): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    const ids = only != null ? [only] : state.tracked;
    for (const id of ids) {
      try {
        await refreshHouse(id);
        state.errors[id] = null;
        console.log(`[prices] house ${id}: ${Object.keys(snapshots.get(id)?.items ?? {}).length} items`);
      } catch (err) {
        state.errors[id] = (err as Error).message;
        console.error(`[prices] house ${id} failed:`, (err as Error).message);
      }
    }
    await persist();
    if (afterRefresh) {
      try {
        await afterRefresh();
      } catch (err) {
        console.error("[addon] after-refresh hook failed:", (err as Error).message);
      }
    }
  } finally {
    refreshing = false;
  }
}

export function startScheduler() {
  if (timer || config.refreshMinutes <= 0) return;
  const every = config.refreshMinutes * 60_000;
  const tick = async () => {
    nextRefreshAt = Date.now() + every;
    if (isConfigured() && state.tracked.length) await refreshTracked();
  };
  // First run shortly after start if the newest snapshot is older than the interval.
  const newest = Math.max(0, ...[...snapshots.values()].map((s) => Date.parse(s.fetchedAt)));
  const firstIn = Date.now() - newest >= every ? 5_000 : every - (Date.now() - newest);
  nextRefreshAt = Date.now() + firstIn;
  setTimeout(() => {
    void tick();
    timer = setInterval(() => void tick(), every);
  }, firstIn);
}

export function trackedStatus(): TrackedHouseStatus[] {
  return state.tracked.map((id) => {
    const snap = snapshots.get(id);
    return {
      id,
      name: snap?.houseName ?? houseName(id),
      fetchedAt: snap?.fetchedAt ?? null,
      itemCount: snap ? Object.keys(snap.items).length : 0,
      error: state.errors[id] ?? null,
    };
  });
}

export function schedulerStatus() {
  return { refreshing, nextRefreshAt: nextRefreshAt ? new Date(nextRefreshAt).toISOString() : null };
}

export function getPrices(houseId: number): PricesResponse {
  const snap = snapshots.get(houseId);
  return {
    houseId,
    houseName: snap?.houseName ?? houseName(houseId),
    fetchedAt: snap?.fetchedAt ?? null,
    items: snap ? withMarket(getDb(), houseId, snap.items, Math.floor(Date.now() / 1000)) : {},
  };
}
