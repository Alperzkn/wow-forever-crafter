import type { AddonStatus, HouseInfo, PricesResponse } from "../../shared/types.ts";
import { houseGroup, preferredHouse } from "../../shared/houses.ts";
import { config } from "../config.ts";
import { renderDataLua, toUnixSeconds, type AddonExportInput } from "./addon-export.ts";
import { resolveAddonsDir, syncAddonFiles, writeAddonData } from "./addon-sync.ts";
import { getPrices, getTracked, knownHouses } from "./store.ts";

/**
 * Orchestrates the in-game addon export: after each price refresh, the preferred house's prices are written
 * as Data.lua into WoW's AddOns folder next to the addon's own files. Never throws; the outcome is in the status.
 */

export interface ExportDeps {
  tracked: number[];
  houses: HouseInfo[];
  prices: (houseId: number) => PricesResponse;
  refreshMinutes: number;
  region: string;
  build: string | null;
  /** ms since epoch; defaults to Date.now() */
  now?: number;
}

/** Null when no house is tracked or the preferred one has no snapshot yet. */
export function buildExportInput(deps: ExportDeps): AddonExportInput | null {
  const preferred = preferredHouse(deps.tracked);
  if (preferred == null) return null;
  const p = deps.prices(preferred);
  if (!p.fetchedAt) return null;
  const info = deps.houses.find((h) => h.id === preferred);
  const faction = info?.faction && info.faction !== "Unknown" ? info.faction : null;
  return {
    writtenAt: Math.floor((deps.now ?? Date.now()) / 1000),
    refreshMinutes: deps.refreshMinutes,
    region: deps.region,
    build: deps.build,
    preferred,
    houses: [
      {
        id: preferred,
        name: info?.name ?? p.houseName,
        faction,
        ruleset: houseGroup(preferred)?.ruleset ?? null,
        fetchedAt: toUnixSeconds(p.fetchedAt),
        prices: p.items,
      },
    ],
  };
}

let buildGetter: () => string | null = () => null;
const status: AddonStatus = { enabled: false, dir: null, lastWrittenAt: null, houseId: null, error: null };

/** Lets index.ts supply the recipe build without the store depending on it. */
export function configureAddon(opts: { build: () => string | null }) {
  buildGetter = opts.build;
}

export function addonStatus(): AddonStatus {
  return { ...status };
}

/** One export run against explicit inputs (testable). Static addon files are synced even before the first snapshot. */
export async function performExport(opts: { dir: string; sourceDir: string; input: AddonExportInput | null }): Promise<AddonStatus> {
  const next: AddonStatus = { ...status, enabled: true, dir: opts.dir, error: null };
  try {
    const copied = await syncAddonFiles(opts.sourceDir, opts.dir);
    if (copied.length) console.log(`[addon] updated ${copied.join(", ")} in ${opts.dir}`);
    if (opts.input) {
      await writeAddonData(opts.dir, renderDataLua(opts.input));
      next.lastWrittenAt = new Date().toISOString();
      next.houseId = opts.input.preferred;
      console.log(`[addon] wrote house ${opts.input.preferred} (${Object.keys(opts.input.houses[0].prices).length} items) to ${opts.dir}`);
    }
  } catch (err) {
    next.error = (err as Error).message;
    console.error(`[addon] export failed:`, next.error);
  }
  return next;
}

export async function exportAddon(): Promise<AddonStatus> {
  const dir = resolveAddonsDir(config.wowAddonsDir);
  if (!dir) {
    Object.assign(status, { enabled: false, dir: null, error: "WOW_ADDONS_DIR is not set and the default folder was not found" });
    return addonStatus();
  }
  const input = buildExportInput({
    tracked: getTracked(),
    houses: knownHouses(),
    prices: getPrices,
    refreshMinutes: config.refreshMinutes,
    region: config.region,
    build: buildGetter(),
  });
  Object.assign(status, await performExport({ dir, sourceDir: config.addonSourceDir, input }));
  return addonStatus();
}
