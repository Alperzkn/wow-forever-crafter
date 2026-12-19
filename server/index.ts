import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { HISTORY_RANGES, type HistoryRange, type HistoryResponse, type ItemHistoryResponse, type Recipe, type RecipeData, type StatusResponse } from "../shared/types.ts";
import { config, isConfigured, paths } from "./config.ts";
import { BlizzardError } from "./lib/blizzard.ts";
import { fetchCharacterProfessions } from "./lib/character.ts";
import { readJson } from "./lib/files.ts";
import { dbStats, itemPoints, legacyHistory } from "./lib/price-store.ts";
import { itemAnalysis, marketFor, parseAnalysisRequest, recipeTimingFor } from "./lib/analysis.ts";
import { importRecipes } from "./lib/recipes-import.ts";
import { clearItemDetailsCache, getItemDetails } from "./lib/item-details.ts";
import { addonStatus, configureAddon, exportAddon } from "./lib/addon.ts";
import {
  getDb,
  getPrices,
  getTracked,
  initStore,
  listHouses,
  refreshTracked,
  schedulerStatus,
  setAfterRefresh,
  setTracked,
  startScheduler,
  trackedStatus,
} from "./lib/store.ts";

await initStore();
if (config.legacyHistoryDays) console.log("[config] HISTORY_DAYS is no longer used; set HOURLY_DAYS (hourly points) and DAILY_DAYS (daily points) instead.");

const app = new Hono();

let importing = false;
let importLog: string[] = [];
let recipesMeta: StatusResponse["recipes"] = null;
/** Recipe list kept in memory for the analysis endpoints; reloaded after an import. */
let recipeList: Recipe[] = [];

async function loadRecipesMeta() {
  const r = await readJson<RecipeData>(paths.recipes);
  const i = await readJson<{ items: unknown[] }>(paths.items);
  recipesMeta = r ? { build: r.build, generatedAt: r.generatedAt, recipeCount: r.recipes.length, itemCount: i?.items.length ?? 0 } : null;
  recipeList = r?.recipes ?? [];
}

const nowSec = () => Math.floor(Date.now() / 1000);
await loadRecipesMeta();

configureAddon({ build: () => recipesMeta?.build ?? null });
setAfterRefresh(async () => {
  await exportAddon();
});
void exportAddon();

app.onError((err, c) => {
  const status = err instanceof BlizzardError ? (err.status === 404 ? 404 : 502) : 500;
  console.error(`[api] ${c.req.method} ${c.req.path}:`, err.message);
  return c.json({ error: err.message }, status);
});

app.get("/api/status", (c) => {
  const s = schedulerStatus();
  const body: StatusResponse = {
    configured: isConfigured(),
    region: config.region,
    rulesetId: config.rulesetId,
    refreshMinutes: config.refreshMinutes,
    refreshing: s.refreshing,
    nextRefreshAt: s.nextRefreshAt,
    recipes: recipesMeta,
    importing,
    importLog: importLog.slice(-30),
    tracked: trackedStatus(),
    addon: addonStatus(),
    db: { ...dbStats(getDb()), hourlyDays: config.hourlyDays, dailyDays: config.dailyDays },
  };
  return c.json(body);
});

app.get("/api/houses", async (c) => {
  const houses = await listHouses(c.req.query("refresh") === "1");
  return c.json({ houses, tracked: getTracked() });
});

app.put("/api/tracked", async (c) => {
  const body = await c.req.json<{ houseIds: number[] }>();
  if (!Array.isArray(body.houseIds)) return c.json({ error: "houseIds must be an array" }, 400);
  await setTracked(body.houseIds.map(Number));
  return c.json({ tracked: getTracked() });
});

app.post("/api/addon/write", async (c) => c.json(await exportAddon()));

app.post("/api/refresh", async (c) => {
  if (!isConfigured()) return c.json({ error: "Blizzard API credentials are not configured (.env)" }, 400);
  const house = c.req.query("house");
  if (house && !getTracked().includes(Number(house))) await setTracked([...getTracked(), Number(house)]);
  await refreshTracked(house ? Number(house) : undefined);
  return c.json({ tracked: trackedStatus() });
});

app.get("/api/prices", (c) => {
  const house = Number(c.req.query("house"));
  if (!house) return c.json({ error: "house query parameter required" }, 400);
  return c.json(getPrices(house));
});

app.get("/api/history", (c) => {
  const house = Number(c.req.query("house"));
  const item = c.req.query("item");
  if (!house || !item) return c.json({ error: "house and item query parameters required" }, 400);
  const body: HistoryResponse = { itemId: Number(item), ...legacyHistory(getDb(), house, Number(item), nowSec()) };
  return c.json(body);
});

/** Positive-integer route param or null. */
const intParam = (raw: string) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};

app.get("/api/item/:id/history", (c) => {
  const id = intParam(c.req.param("id"));
  const house = Number(c.req.query("house"));
  const range = c.req.query("range") as HistoryRange | undefined;
  if (!id || !house) return c.json({ error: "item id and house are required" }, 400);
  if (!range || !HISTORY_RANGES.includes(range)) return c.json({ error: `range must be one of ${HISTORY_RANGES.join(", ")}` }, 400);
  const body: ItemHistoryResponse = { itemId: id, range, points: itemPoints(getDb(), house, id, range, nowSec()) };
  return c.json(body);
});

app.get("/api/item/:id/analysis", (c) => {
  const id = intParam(c.req.param("id"));
  const house = Number(c.req.query("house"));
  if (!id || !house) return c.json({ error: "item id and house are required" }, 400);
  return c.json(itemAnalysis(getDb(), house, id, getPrices(house).items[id], nowSec()));
});

app.post("/api/recipe/:spellId/timing", async (c) => {
  const spellId = intParam(c.req.param("spellId"));
  const house = Number(c.req.query("house"));
  if (!spellId || !house) return c.json({ error: "spell id and house are required" }, 400);
  const req = parseAnalysisRequest(await c.req.json().catch(() => null));
  if (!req) return c.json({ error: "body must be { basis: min|p10|market, cut: 0..100, vendor: { [itemId]: copper }, knownRecipes?: number[] }" }, 400);
  const recipe = recipeList.find((r) => r.spellId === spellId);
  if (!recipe) return c.json({ error: `No recipe with spell id ${spellId}` }, 404);
  return c.json(recipeTimingFor(getDb(), house, recipe, req, getPrices(house).items, nowSec()));
});

app.post("/api/market", async (c) => {
  const house = Number(c.req.query("house"));
  if (!house) return c.json({ error: "house query parameter required" }, 400);
  const req = parseAnalysisRequest(await c.req.json().catch(() => null));
  if (!req) return c.json({ error: "body must be { basis: min|p10|market, cut: 0..100, vendor: { [itemId]: copper }, knownRecipes?: number[] }" }, 400);
  return c.json(marketFor(getDb(), house, recipeList, req, getPrices(house).items, nowSec()));
});

app.get("/api/recipes", async (c) => {
  const data = await readJson(paths.recipes);
  if (!data) return c.json({ error: "No recipe data yet. Run the recipe import (Settings page or `npm run recipes`)." }, 404);
  return c.json(data);
});

app.get("/api/items", async (c) => {
  const data = await readJson(paths.items);
  if (!data) return c.json({ error: "No item data yet. Run the recipe import." }, 404);
  return c.json(data);
});

app.get("/api/item/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "Item id must be a positive integer" }, 400);
  const details = await getItemDetails(id);
  if (!details) return c.json({ error: `No details for item ${id}. Re-run the recipe import if this is a known item.` }, 404);
  return c.json(details);
});

app.post("/api/recipes/import", async (c) => {
  if (importing) return c.json({ error: "An import is already running" }, 409);
  importing = true;
  importLog = [];
  const log = (line: string) => {
    importLog.push(line);
    console.log(`[recipes] ${line}`);
  };
  // Run in the background; the UI polls /api/status for the log.
  void importRecipes(log)
    .then(loadRecipesMeta)
    .then(clearItemDetailsCache)
    .catch((err: Error) => log(`Import failed: ${err.message}`))
    .finally(() => {
      importing = false;
    });
  return c.json({ started: true }, 202);
});

app.get("/api/vendor-reagents", async (c) => {
  const data = await readJson<{ itemIds: number[] }>(paths.vendorReagents);
  return c.json({ itemIds: data?.itemIds ?? [] });
});

app.get("/api/character/professions", async (c) => {
  const name = c.req.query("name")?.trim();
  const surname = c.req.query("surname")?.trim();
  if (!name || !surname) return c.json({ error: "name and surname are required" }, 400);
  if (!isConfigured()) return c.json({ error: "Blizzard API credentials are not configured (.env)" }, 400);
  try {
    return c.json(await fetchCharacterProfessions(name, surname));
  } catch (err) {
    if (err instanceof BlizzardError && err.status === 404) {
      return c.json(
        { error: `Character ${name} ${surname} not found. Forever characters appear in the API from level 10, after you log out.` },
        404,
      );
    }
    throw err;
  }
});

// Production: serve the built web app
if (config.production && fs.existsSync(config.distDir)) {
  const root = path.relative(process.cwd(), config.distDir) || ".";
  app.use("/*", serveStatic({ root }));
  app.get("*", serveStatic({ path: path.join(root, "index.html") }));
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`WoW Forever Crafter API on http://localhost:${info.port} (region ${config.region}, ruleset ${config.rulesetId})`);
  if (!isConfigured()) console.log("  ! No Blizzard credentials yet: copy .env.example to .env and fill in the client id/secret.");
  if (!recipesMeta) console.log("  ! No recipe data yet: run `npm run recipes` or use the Settings page.");
  if (config.production) console.log(`  Open http://localhost:${info.port}`);
});

startScheduler();
