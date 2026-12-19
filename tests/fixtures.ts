import type { ImportTables } from "../server/lib/recipes-import.ts";

/** Small slice of client tables, shaped like wago.tools CSV rows (all values are strings). */
export function fixtureTables(): ImportTables {
  const reagentRow = (spellId: number, reagents: [number, number][]) => {
    const row: Record<string, string> = { ID: String(spellId), SpellID: String(spellId) };
    for (let i = 0; i < 8; i++) {
      row[`Reagent_${i}`] = String(reagents[i]?.[0] ?? 0);
      row[`ReagentCount_${i}`] = String(reagents[i]?.[1] ?? 0);
    }
    return row;
  };
  return {
    SkillLine: [
      { ID: "197", DisplayName_lang: "Tailoring", CategoryID: "11" },
      { ID: "171", DisplayName_lang: "Alchemy", CategoryID: "11" },
      { ID: "333", DisplayName_lang: "Enchanting", CategoryID: "11" },
      { ID: "182", DisplayName_lang: "Herbalism", CategoryID: "11" },
      { ID: "185", DisplayName_lang: "Cooking", CategoryID: "9" },
      { ID: "8", DisplayName_lang: "Fire", CategoryID: "7" },
      { ID: "165", DisplayName_lang: "Leatherworking", CategoryID: "11" },
    ],
    SkillLineAbility: [
      { ID: "1", SkillLine: "197", Spell: "2963", MinSkillLineRank: "1", TrivialSkillLineRankHigh: "50", TrivialSkillLineRankLow: "25" },
      { ID: "2", SkillLine: "197", Spell: "3839", MinSkillLineRank: "125", TrivialSkillLineRankHigh: "160", TrivialSkillLineRankLow: "135" },
      { ID: "3", SkillLine: "171", Spell: "2330", MinSkillLineRank: "1", TrivialSkillLineRankHigh: "55", TrivialSkillLineRankLow: "30" },
      { ID: "4", SkillLine: "333", Spell: "7418", MinSkillLineRank: "1", TrivialSkillLineRankHigh: "70", TrivialSkillLineRankLow: "50" },
      { ID: "5", SkillLine: "182", Spell: "2366", MinSkillLineRank: "1", TrivialSkillLineRankHigh: "0", TrivialSkillLineRankLow: "0" },
      { ID: "6", SkillLine: "185", Spell: "2538", MinSkillLineRank: "1", TrivialSkillLineRankHigh: "45", TrivialSkillLineRankLow: "25" },
      // duplicate row for the same spell/skill line must be ignored
      { ID: "7", SkillLine: "197", Spell: "2963", MinSkillLineRank: "1", TrivialSkillLineRankHigh: "50", TrivialSkillLineRankLow: "25" },
      // class spell under a non-profession skill line
      { ID: "8", SkillLine: "8", Spell: "133", MinSkillLineRank: "0", TrivialSkillLineRankHigh: "0", TrivialSkillLineRankLow: "0" },
    ],
    SpellReagents: [
      reagentRow(2963, [[2589, 2]]),
      reagentRow(3839, [[4306, 4]]),
      reagentRow(2330, [[2447, 1], [765, 1], [3371, 1]]),
      reagentRow(7418, [[10940, 1]]),
      reagentRow(2538, [[2672, 1]]),
      reagentRow(133, [[17056, 1]]),
    ],
    SpellEffect: [
      { ID: "1", SpellID: "2963", EffectIndex: "0", Effect: "24", EffectItemType: "2996", EffectBasePoints: "1", EffectDieSides: "0" },
      { ID: "2", SpellID: "3839", EffectIndex: "0", Effect: "24", EffectItemType: "4305", EffectBasePoints: "1", EffectDieSides: "0" },
      // random 1–3 potions → average 2
      { ID: "3", SpellID: "2330", EffectIndex: "0", Effect: "24", EffectItemType: "118", EffectBasePoints: "1", EffectDieSides: "3" },
      { ID: "4", SpellID: "7418", EffectIndex: "0", Effect: "53", EffectItemType: "0", EffectBasePoints: "0", EffectDieSides: "0" },
      { ID: "5", SpellID: "2538", EffectIndex: "0", Effect: "24", EffectItemType: "2679", EffectBasePoints: "1", EffectDieSides: "0" },
      // Swiftness Potion's effect: run speed +50% (used by item tooltips, not a recipe)
      { ID: "6", SpellID: "2379", EffectIndex: "0", Effect: "6", EffectItemType: "0", EffectBasePointsF: "50", EffectAuraPeriod: "0" },
    ],
    SpellName: [
      { ID: "2963", Name_lang: "Bolt of Linen Cloth" },
      { ID: "3839", Name_lang: "Bolt of Silk Cloth" },
      { ID: "2330", Name_lang: "Minor Healing Potion" },
      { ID: "7418", Name_lang: "Enchant Bracer - Minor Health" },
      { ID: "2538", Name_lang: "Charred Wolf Meat" },
    ],
    ItemSparse: [
      { ID: "2589", Display_lang: "Linen Cloth", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "55", SellPrice: "13", VendorStackCount: "1" },
      { ID: "2996", Display_lang: "Bolt of Linen Cloth", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "160", SellPrice: "40", VendorStackCount: "1" },
      { ID: "4306", Display_lang: "Silk Cloth", OverallQualityID: "1", ItemLevel: "25", BuyPrice: "600", SellPrice: "150", VendorStackCount: "1" },
      { ID: "4305", Display_lang: "Bolt of Silk Cloth", OverallQualityID: "1", ItemLevel: "25", BuyPrice: "2400", SellPrice: "600", VendorStackCount: "1" },
      { ID: "2447", Display_lang: "Peacebloom", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "20", SellPrice: "5", VendorStackCount: "1" },
      { ID: "765", Display_lang: "Silverleaf", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "20", SellPrice: "5", VendorStackCount: "1" },
      { ID: "3371", Display_lang: "Empty Vial", OverallQualityID: "1", ItemLevel: "1", BuyPrice: "20", SellPrice: "1", VendorStackCount: "1" },
      { ID: "118", Display_lang: "Minor Healing Potion", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "20", SellPrice: "5", VendorStackCount: "1" },
      { ID: "10940", Display_lang: "Strange Dust", OverallQualityID: "1", ItemLevel: "10", BuyPrice: "0", SellPrice: "0", VendorStackCount: "1" },
      { ID: "2672", Display_lang: "Stringy Wolf Meat", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "16", SellPrice: "4", VendorStackCount: "1" },
      { ID: "2679", Display_lang: "Charred Wolf Meat", OverallQualityID: "1", ItemLevel: "5", BuyPrice: "16", SellPrice: "4", VendorStackCount: "1" },
      { ID: "999999", Display_lang: "", OverallQualityID: "0", ItemLevel: "0", BuyPrice: "0", SellPrice: "0", VendorStackCount: "1" },
      {
        ID: "2459",
        Display_lang: "Swiftness Potion",
        OverallQualityID: "1",
        ItemLevel: "15",
        RequiredLevel: "5",
        Bonding: "0",
        Stackable: "5",
        BuyPrice: "100",
        SellPrice: "25",
        VendorStackCount: "1",
      },
      {
        ID: "7453",
        Display_lang: "Pattern: Swift Boots",
        Description_lang: "Teaches you how to craft Swift Boots.",
        OverallQualityID: "2",
        ItemLevel: "40",
        Bonding: "2",
        Stackable: "1",
        RequiredSkill: "165",
        RequiredSkillRank: "175",
        BuyPrice: "3500",
        SellPrice: "875",
        VendorStackCount: "1",
      },
    ],
    Item: [
      { ID: "2459", ClassID: "0", SubclassID: "1", InventoryType: "0", IconFileDataID: "134875" },
      { ID: "7453", ClassID: "9", SubclassID: "1", InventoryType: "0" },
      { ID: "2996", ClassID: "7", SubclassID: "5", InventoryType: "0", IconFileDataID: "132891" },
      { ID: "944", ClassID: "2", SubclassID: "10", InventoryType: "17", IconFileDataID: "135168" },
      { ID: "263015", ClassID: "2", SubclassID: "10", InventoryType: "17" },
    ],
    ItemClass: [
      { ID: "1", ClassID: "0", ClassName_lang: "Consumable" },
      { ID: "10", ClassID: "9", ClassName_lang: "Recipe" },
      { ID: "8", ClassID: "7", ClassName_lang: "Trade Goods" },
      { ID: "3", ClassID: "2", ClassName_lang: "Weapon" },
    ],
    ItemSubClass: [
      { ID: "2", ClassID: "0", SubClassID: "1", DisplayName_lang: "Potion" },
      { ID: "50", ClassID: "9", SubClassID: "1", DisplayName_lang: "Leatherworking" },
      { ID: "40", ClassID: "7", SubClassID: "5", DisplayName_lang: "Cloth" },
      { ID: "5", ClassID: "2", SubClassID: "10", DisplayName_lang: "Staff" },
    ],
    ItemXItemEffect: [
      { ID: "1", ItemEffectID: "97296", ItemID: "2459" },
      { ID: "2", ItemEffectID: "98597", ItemID: "7453" },
    ],
    ItemEffect: [
      // potions share a category cooldown; the per-spell cooldown is 0
      { ID: "97296", TriggerType: "0", SpellID: "2379", CoolDownMSec: "0", CategoryCoolDownMSec: "120000" },
      { ID: "98597", TriggerType: "6", SpellID: "7954", CoolDownMSec: "-1", CategoryCoolDownMSec: "-1" },
    ],
    Spell: [
      { ID: "2379", Description_lang: "Increases run speed by $s1% for $d1." },
      { ID: "7954", Description_lang: "" },
    ],
    SpellMisc: [{ ID: "321402", SpellID: "2379", DurationIndex: "8" }],
    SpellDuration: [{ ID: "8", Duration: "15000" }],
    // Classic Era item table: names for items the Forever client table lacks (2589 must NOT override Forever's row)
    ItemSparseFallback: [
      { ID: "944", Display_lang: "Elemental Mage Staff", OverallQualityID: "3", ItemLevel: "42", BuyPrice: "0", SellPrice: "22000", VendorStackCount: "1" },
      { ID: "2589", Display_lang: "WRONG NAME", OverallQualityID: "4", ItemLevel: "99", BuyPrice: "1", SellPrice: "1", VendorStackCount: "1" },
    ],
    ManifestInterfaceData: [
      { ID: "134875", FilePath: "interface/icons/", FileName: "INV_Potion_95.blp" },
      { ID: "132891", FilePath: "interface/icons/", FileName: "INV_Fabric_Linen_02.blp" },
      { ID: "135168", FilePath: "interface/icons/", FileName: "INV_Staff_13.blp" },
    ],
  };
}
