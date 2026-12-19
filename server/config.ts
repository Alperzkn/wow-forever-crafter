import path from "node:path";
import fs from "node:fs";
import { config as loadEnv } from "dotenv";

loadEnv({ quiet: true });

const root = path.resolve(import.meta.dirname, "..");

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  const v = Number(raw);
  return Number.isFinite(v) ? v : fallback;
}

const region = (process.env.REGION ?? "eu").trim().toLowerCase();
if (!["us", "eu", "kr", "tw"].includes(region)) {
  throw new Error(`REGION must be one of us, eu, kr, tw (got "${region}")`);
}

export const config = {
  root,
  dataDir: path.resolve(process.env.DATA_DIR ?? path.join(root, "data")),
  distDir: path.join(root, "dist"),
  port: num("PORT", 8787),
  region,
  rulesetId: num("RULESET_ID", 2),
  refreshMinutes: num("REFRESH_MINUTES", 60),
  /** Days of hourly points to keep */
  hourlyDays: num("HOURLY_DAYS", 30),
  /** Days of daily points to keep */
  dailyDays: num("DAILY_DAYS", 400),
  /** True when the retired HISTORY_DAYS variable is still set (we log a hint) */
  legacyHistoryDays: (process.env.HISTORY_DAYS ?? "").trim() !== "",
  clientId: process.env.BLIZZARD_CLIENT_ID?.trim() ?? "",
  clientSecret: process.env.BLIZZARD_CLIENT_SECRET?.trim() ?? "",
  wagoBuild: process.env.WAGO_BUILD?.trim() || null,
  /** WoW AddOns folder for the in-game addon export; null = detect the Mac default or stay off */
  wowAddonsDir: process.env.WOW_ADDONS_DIR?.trim() || null,
  addonSourceDir: path.join(root, "addon", "ForeverCrafter"),
  production: process.env.NODE_ENV === "production",
};

export const paths = {
  recipes: path.join(config.dataDir, "recipes.json"),
  items: path.join(config.dataDir, "items.json"),
  itemDetails: path.join(config.dataDir, "item-details.json"),
  state: path.join(config.dataDir, "state.json"),
  snapshots: path.join(config.dataDir, "snapshots"),
  history: path.join(config.dataDir, "history"),
  db: path.join(config.dataDir, "prices.sqlite"),
  cache: path.join(config.dataDir, "cache"),
  vendorReagents: path.join(config.dataDir, "vendor-reagents.json"),
};

for (const dir of [config.dataDir, paths.snapshots, paths.history, paths.cache]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const isConfigured = () => Boolean(config.clientId && config.clientSecret);
