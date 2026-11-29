/**
 * One-off: list the auction houses, or snapshot one.
 *   npm run fetch              -> list houses
 *   npm run fetch -- 113       -> snapshot house 113 and print a summary
 */
import { isConfigured } from "../config.ts";
import { initStore, listHouses, refreshHouse } from "../lib/store.ts";

if (!isConfigured()) {
  console.error("Set BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET in .env first.");
  process.exit(1);
}
await initStore();
const arg = process.argv[2];
if (!arg) {
  const houses = await listHouses(true);
  console.table(houses);
} else {
  const snap = await refreshHouse(Number(arg));
  const items = Object.entries(snap.items);
  console.log(`${snap.houseName}: ${items.length} items with buyouts at ${snap.fetchedAt}`);
  console.table(
    items
      .sort((a, b) => b[1].quantity - a[1].quantity)
      .slice(0, 15)
      .map(([id, s]) => ({ item: Number(id), ...s })),
  );
}
