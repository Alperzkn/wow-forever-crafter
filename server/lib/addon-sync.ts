import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/**
 * Puts the in-game addon into WoW's AddOns folder: the static files from `addon/ForeverCrafter/` and the
 * generated `Data.lua`. Only `<addonsDir>/ForeverCrafter/` is ever touched.
 */

export const ADDON_FOLDER = "ForeverCrafter";
export const ADDON_FILES = ["ForeverCrafter.toc", "Core.lua"] as const;
export const MAC_DEFAULT_ADDONS_DIR = "/Applications/World of Warcraft/_forever_/Interface/AddOns";

/** WOW_ADDONS_DIR wins; otherwise the Mac default when that folder exists; otherwise null (export off). */
export function resolveAddonsDir(envValue: string | null, exists: (p: string) => boolean = fs.existsSync): string | null {
  const v = envValue?.trim();
  if (v) return v;
  return exists(MAC_DEFAULT_ADDONS_DIR) ? MAC_DEFAULT_ADDONS_DIR : null;
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await fsp.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** The AddOns folder itself must already exist (a typo in WOW_ADDONS_DIR must not create a directory tree). */
async function assertAddonsDir(addonsDir: string): Promise<void> {
  const st = await fsp.stat(addonsDir).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`AddOns folder not found: ${addonsDir}`);
}

/** Creates only the ForeverCrafter level inside an existing AddOns folder. */
async function ensureAddonFolder(addonsDir: string): Promise<string> {
  await assertAddonsDir(addonsDir);
  const folder = path.join(addonsDir, ADDON_FOLDER);
  await fsp.mkdir(folder).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err;
  });
  return folder;
}

async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, content);
  await fsp.rename(tmp, file);
}

/** Copies ADDON_FILES from sourceDir into <addonsDir>/ForeverCrafter when missing or different. Returns the names copied. */
export async function syncAddonFiles(sourceDir: string, addonsDir: string): Promise<string[]> {
  const copied: string[] = [];
  await ensureAddonFolder(addonsDir);
  for (const name of ADDON_FILES) {
    const content = await fsp.readFile(path.join(sourceDir, name), "utf8");
    const target = path.join(addonsDir, ADDON_FOLDER, name);
    if ((await readOrNull(target)) === content) continue;
    await writeAtomic(target, content);
    copied.push(name);
  }
  return copied;
}

/** Writes <addonsDir>/ForeverCrafter/Data.lua atomically and returns its path. */
export async function writeAddonData(addonsDir: string, lua: string): Promise<string> {
  const target = path.join(await ensureAddonFolder(addonsDir), "Data.lua");
  await writeAtomic(target, lua);
  return target;
}
