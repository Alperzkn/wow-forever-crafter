import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ADDON_FILES, MAC_DEFAULT_ADDONS_DIR, resolveAddonsDir, syncAddonFiles, writeAddonData } from "../server/lib/addon-sync.ts";

const dirs: string[] = [];
const tmp = async (name: string) => {
  const d = await mkdtemp(path.join(tmpdir(), `fc-${name}-`));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("resolveAddonsDir", () => {
  it("prefers WOW_ADDONS_DIR, then the Mac default when it exists, else null", () => {
    expect(resolveAddonsDir("/x/AddOns", () => false)).toBe("/x/AddOns");
    expect(resolveAddonsDir(null, (p) => p === MAC_DEFAULT_ADDONS_DIR)).toBe(MAC_DEFAULT_ADDONS_DIR);
    expect(resolveAddonsDir("", () => false)).toBeNull();
  });
});

describe("syncAddonFiles", () => {
  it("copies the addon files once and again only when they change", async () => {
    const source = await tmp("src");
    const addons = await tmp("addons");
    await writeFile(path.join(source, "ForeverCrafter.toc"), "## Title: Forever Crafter\n");
    await writeFile(path.join(source, "Core.lua"), "-- v1\n");
    expect((await syncAddonFiles(source, addons)).sort()).toEqual([...ADDON_FILES].sort());
    expect(await readFile(path.join(addons, "ForeverCrafter", "Core.lua"), "utf8")).toBe("-- v1\n");
    expect(await syncAddonFiles(source, addons)).toEqual([]);
    await writeFile(path.join(source, "Core.lua"), "-- v2\n");
    expect(await syncAddonFiles(source, addons)).toEqual(["Core.lua"]);
    expect(await readFile(path.join(addons, "ForeverCrafter", "Core.lua"), "utf8")).toBe("-- v2\n");
  });
});

describe("writeAddonData", () => {
  it("writes Data.lua atomically and leaves no temp file", async () => {
    const addons = await tmp("addons");
    const p = await writeAddonData(addons, "ForeverCrafterData = {}");
    expect(p).toBe(path.join(addons, "ForeverCrafter", "Data.lua"));
    expect(await readdir(path.join(addons, "ForeverCrafter"))).toEqual(["Data.lua"]);
    expect(await readFile(p, "utf8")).toBe("ForeverCrafterData = {}");
  });
  it("rejects when the folder cannot be written, so the caller can report it", async () => {
    await expect(writeAddonData("/nonexistent-root-for-fc/AddOns", "x")).rejects.toThrow();
  });
});

describe("missing AddOns folder (a typo in WOW_ADDONS_DIR)", () => {
  it("writeAddonData rejects instead of creating a directory tree", async () => {
    const missing = path.join(await tmp("root"), "Aplications", "AddOns");
    await expect(writeAddonData(missing, "x")).rejects.toThrow(/AddOns folder not found/);
    await expect(readdir(path.dirname(missing))).rejects.toThrow();
  });
  it("syncAddonFiles rejects the same way", async () => {
    const source = await tmp("src");
    await writeFile(path.join(source, "ForeverCrafter.toc"), "t");
    await writeFile(path.join(source, "Core.lua"), "c");
    const missing = path.join(await tmp("root"), "nope");
    await expect(syncAddonFiles(source, missing)).rejects.toThrow(/AddOns folder not found/);
  });
});
