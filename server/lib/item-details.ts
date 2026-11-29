import { stat } from "node:fs/promises";
import type { ItemDetails, ItemDetailsFile } from "../../shared/types.ts";
import { paths } from "../config.ts";
import { readJson } from "./files.ts";

/**
 * Parsed item-details.json, cached until the file changes on disk. Keyed on mtime + size so a
 * CLI `npm run recipes` (a separate process) is picked up without restarting the server.
 */
let cache: { file: string; key: string; data: ItemDetailsFile } | null = null;

export async function getItemDetails(id: number, file = paths.itemDetails): Promise<ItemDetails | null> {
  let key: string;
  try {
    const s = await stat(file);
    key = `${s.mtimeMs}:${s.size}`;
  } catch {
    cache = null;
    return null;
  }
  if (!cache || cache.file !== file || cache.key !== key) {
    const data = await readJson<ItemDetailsFile>(file);
    if (!data) {
      cache = null;
      return null;
    }
    cache = { file, key, data };
  }
  return cache.data.items[String(id)] ?? null;
}

export function clearItemDetailsCache(): void {
  cache = null;
}
