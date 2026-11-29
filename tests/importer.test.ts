import { describe, expect, it } from "vitest";
import { buildItemDetails, buildRecipeData, pickForeverBuild } from "../server/lib/recipes-import.ts";
import { fixtureTables } from "./fixtures.ts";

describe("buildRecipeData", () => {
  const { recipes, items } = buildRecipeData(fixtureTables(), "1.60.1.70790");

  it("keeps only professions with craftable recipes", () => {
    expect(recipes.professions.map((p) => p.name)).toEqual(["Alchemy", "Enchanting", "Tailoring", "Cooking"]);
    expect(recipes.professions.find((p) => p.name === "Cooking")?.secondary).toBe(true);
  });

  it("builds recipes with reagents, product and counts", () => {
    const bolt = recipes.recipes.find((r) => r.spellId === 2963)!;
    expect(bolt).toMatchObject({ name: "Bolt of Linen Cloth", professionId: 197, productId: 2996, productCount: 1, kind: "item", skill: 1, trivialHigh: 50 });
    expect(bolt.reagents).toEqual([{ itemId: 2589, count: 2 }]);
    expect(recipes.recipes.filter((r) => r.spellId === 2963)).toHaveLength(1);
  });

  it("averages random product counts", () => {
    expect(recipes.recipes.find((r) => r.spellId === 2330)?.productCount).toBe(2);
  });

  it("marks enchants as non-item crafts", () => {
    expect(recipes.recipes.find((r) => r.spellId === 7418)).toMatchObject({ kind: "enchant", productId: null });
  });

  it("ignores class spells and gathering", () => {
    expect(recipes.recipes.some((r) => r.spellId === 133 || r.spellId === 2366)).toBe(false);
  });

  it("exports named items only, with an empty icon when the Item row is missing", () => {
    expect(items.items).toHaveLength(13);
    expect(items.items.find((i) => i[0] === 3371)).toEqual([3371, "Empty Vial", 1, 1, 20, 1, 1, ""]);
  });

  it("resolves the icon name through Item.IconFileDataID and ManifestInterfaceData, lowercased without .blp", () => {
    expect(items.items.find((i) => i[0] === 2996)?.[7]).toBe("inv_fabric_linen_02");
    expect(items.items.find((i) => i[0] === 2459)?.[7]).toBe("inv_potion_95");
  });

  it("reads product counts from EffectBasePointsF (Forever 1.60 builds)", () => {
    const t = fixtureTables();
    t.SpellEffect = t.SpellEffect.map(({ EffectBasePoints: _b, EffectDieSides: _d, ...row }) => ({
      ...row,
      EffectBasePointsF: row.SpellID === "2963" ? "200" : "1",
    }));
    const r = buildRecipeData(t, "x").recipes.recipes;
    expect(r.find((x) => x.spellId === 2963)?.productCount).toBe(200);
    expect(r.find((x) => x.spellId === 3839)?.productCount).toBe(1);
  });

  it("accepts bracketed reagent columns", () => {
    const t = fixtureTables();
    t.SpellReagents = t.SpellReagents.map((row) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(row)) out[k.replace(/_(\d)$/, "[$1]")] = v;
      return out;
    });
    const r = buildRecipeData(t, "x").recipes.recipes.find((x) => x.spellId === 2330)!;
    expect(r.reagents).toHaveLength(3);
  });
});

describe("buildItemDetails", () => {
  const { items } = buildItemDetails(fixtureTables(), "x");

  it("renders use effects with duration and cooldown context", () => {
    expect(items["2459"]).toMatchObject({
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
      sellPrice: 25,
      buyPrice: 100,
      vendorStack: 1,
    });
    expect(items["2459"].effects).toEqual([{ trigger: "use", text: "Increases run speed by 50% for 15 sec. (2 min cooldown)" }]);
  });

  it("keeps recipe description, binding and required skill, and drops effects with empty text", () => {
    expect(items["7453"]).toMatchObject({
      bonding: 2,
      description: "Teaches you how to craft Swift Boots.",
      requiredSkill: { id: 165, name: "Leatherworking", rank: 175 },
    });
    expect(items["7453"].effects).toEqual([]);
  });

  it("omits the shared 3 second cooldown that every elixir and flask carries", () => {
    const t = fixtureTables();
    t.ItemEffect = t.ItemEffect.map((r) => (r.ID === "97296" ? { ...r, CategoryCoolDownMSec: "3000" } : r));
    expect(buildItemDetails(t, "x").items["2459"].effects[0].text).toBe("Increases run speed by 50% for 15 sec.");
  });

  it("renders spell tokens inside item descriptions and trims stray line breaks", () => {
    const t = fixtureTables();
    t.ItemSparse = t.ItemSparse.map((r) => (r.ID === "7453" ? { ...r, Description_lang: "Sometimes deals $2379s1% extra damage.\r\n" } : r));
    expect(buildItemDetails(t, "x").items["7453"].description).toBe("Sometimes deals 50% extra damage.");
  });

  it("still produces a record for items with no Item/effect rows", () => {
    expect(items["2589"]).toMatchObject({ name: "Linen Cloth", className: null, effects: [] });
  });

  it("names inventory slots", () => {
    const t = fixtureTables();
    t.Item.push({ ID: "4306", ClassID: "4", SubclassID: "1", InventoryType: "8" });
    expect(buildItemDetails(t, "x").items["4306"].inventoryType).toBe("Feet");
  });
});

describe("pickForeverBuild", () => {
  it("picks the newest Forever build from a product map", () => {
    expect(
      pickForeverBuild({
        wow_classic_era: [{ version: "1.15.8.65000" }],
        wow_forever: [{ version: "1.60.1.69913" }, { version: "1.60.1.70790" }, { version: "1.60.1.70399" }],
        wow: [{ version: "12.0.5.70000" }],
      }),
    ).toBe("1.60.1.70790");
  });
  it("falls back to 1.6x versions when product names are unknown", () => {
    expect(pickForeverBuild([{ version: "1.15.8.1" }, { version: "1.60.2.71000" }])).toBe("1.60.2.71000");
  });
  it("returns null when nothing matches", () => {
    expect(pickForeverBuild({ wow: [{ version: "12.0.1.1" }] })).toBeNull();
  });
});
