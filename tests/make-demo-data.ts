/**
 * Dev helper: writes a throwaway data folder with fixture recipes and synthetic prices,
 * for checking the UI without Blizzard credentials. Not real market data.
 *   DATA_DIR=/tmp/fc-demo npx tsx tests/make-demo-data.ts
 */
import fs from "node:fs";
import path from "node:path";
import { buildRecipeData } from "../server/lib/recipes-import.ts";
import { aggregateAuctions } from "../server/lib/aggregate.ts";
import { openDb } from "../server/lib/db.ts";
import { recordSnapshot } from "../server/lib/price-store.ts";
import type { RawAuction } from "../server/lib/blizzard.ts";
import { fixtureTables } from "./fixtures.ts";

const dir = process.env.DATA_DIR;
if (!dir) throw new Error("Set DATA_DIR");
fs.mkdirSync(path.join(dir, "snapshots"), { recursive: true });

const { recipes, items } = buildRecipeData(fixtureTables(), "fixture");
fs.writeFileSync(path.join(dir, "recipes.json"), JSON.stringify(recipes));
fs.writeFileSync(path.join(dir, "items.json"), JSON.stringify(items));
fs.copyFileSync("data/vendor-reagents.json", path.join(dir, "vendor-reagents.json"));

const base: Record<number, number> = { 2589: 45, 2996: 160, 4306: 380, 4305: 1900, 2447: 35, 765: 28, 3371: 60, 118: 210, 10940: 900, 2672: 20, 2679: 90 };
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const houseId = 113;
const products = new Set([2996, 4305, 118, 2679]);
const db = openDb(path.join(dir, "prices.sqlite"));
const now = Date.now();
let last: RawAuction[] = [];
// 30 days of hourly snapshots with visible patterns: reagents cheap at 02:00–04:00 UTC and on Tuesdays, products dear on Saturdays
for (let i = 30 * 24; i >= 0; i--) {
  const t = now - i * 3_600_000;
  const d = new Date(t);
  const auctions: RawAuction[] = [];
  let id = 1;
  for (const [item, price] of Object.entries(base)) {
    const itemId = Number(item);
    let drift = 1 + 0.25 * Math.sin((i + itemId) / 9) + (rnd() - 0.5) * 0.1;
    if (!products.has(itemId) && d.getUTCHours() >= 2 && d.getUTCHours() <= 4) drift *= 0.8;
    if (!products.has(itemId) && d.getUTCDay() === 2) drift *= 0.85;
    if (products.has(itemId) && d.getUTCDay() === 6) drift *= 1.2;
    for (let k = 0; k < 12; k++) {
      auctions.push({ id: id++, item: { id: itemId }, quantity: 1 + Math.floor(rnd() * 20), unit_price: Math.round(price * drift * (1 + k * 0.04)) });
    }
  }
  recordSnapshot(db, houseId, Math.floor(t / 1000), aggregateAuctions(auctions), { hourlyDays: 30, dailyDays: 400 });
  last = auctions;
}
db.close();
fs.writeFileSync(
  path.join(dir, "snapshots", `${houseId}.json`),
  JSON.stringify({ houseId, houseName: "Alliance Auction House", fetchedAt: new Date(now).toISOString(), items: aggregateAuctions(last) }),
);
fs.writeFileSync(
  path.join(dir, "state.json"),
  JSON.stringify({
    houses: [
      { id: 113, name: "Alliance Auction House", faction: "Alliance" },
      { id: 114, name: "Horde Auction House", faction: "Horde" },
      { id: 115, name: "Blackwater Auction House", faction: "Neutral" },
    ],
    housesFetchedAt: new Date(now).toISOString(),
    tracked: [houseId],
    errors: {},
  }),
);
console.log("demo data written to", dir);
