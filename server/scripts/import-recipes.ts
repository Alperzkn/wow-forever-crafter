import { importRecipes } from "../lib/recipes-import.ts";

try {
  await importRecipes((line) => console.log(line));
} catch (err) {
  console.error("Recipe import failed:", (err as Error).message);
  process.exit(1);
}
