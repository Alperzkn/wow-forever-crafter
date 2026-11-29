import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clearItemDetailsCache, getItemDetails } from "../server/lib/item-details.ts";

const rec = {
  id: 2459,
  name: "Swiftness Potion",
  quality: 1,
  itemLevel: 15,
  requiredLevel: 5,
  bonding: 0,
  stackable: 5,
  className: "Consumable",
  subclassName: "Potion",
  inventoryType: null,
  description: null,
  requiredSkill: null,
  effects: [],
  sellPrice: 25,
  buyPrice: 100,
  vendorStack: 1,
};
const fileWith = (items: Record<string, unknown>) => JSON.stringify({ build: "x", generatedAt: "now", items });

describe("getItemDetails", () => {
  it("returns the record for a known id and null otherwise", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fc-details-"));
    const file = path.join(dir, "item-details.json");
    await writeFile(file, fileWith({ "2459": rec }));
    clearItemDetailsCache();
    expect(await getItemDetails(2459, file)).toEqual(rec);
    expect(await getItemDetails(1, file)).toBeNull();
  });

  it("picks up a file rewritten by a CLI import without a restart", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fc-details-"));
    const file = path.join(dir, "item-details.json");
    await writeFile(file, fileWith({ "2459": rec }));
    clearItemDetailsCache();
    expect(await getItemDetails(2459, file)).toEqual(rec);
    await writeFile(file, fileWith({}));
    expect(await getItemDetails(2459, file)).toBeNull();
  });

  it("does not remember a missing file forever", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fc-details-"));
    const file = path.join(dir, "item-details.json");
    clearItemDetailsCache();
    expect(await getItemDetails(2459, file)).toBeNull();
    await writeFile(file, fileWith({ "2459": rec }));
    expect(await getItemDetails(2459, file)).toEqual(rec);
    await rm(dir, { recursive: true, force: true });
  });

  it("returns null when the file does not exist", async () => {
    clearItemDetailsCache();
    expect(await getItemDetails(2459, "/nonexistent/item-details.json")).toBeNull();
  });
});
