import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { PriceEntry } from "../shared/types.ts";
import { renderDataLua, type AddonExportInput } from "../server/lib/addon-export.ts";
import { newLua, type LuaVm } from "./lua/run.ts";

const stub = fs.readFileSync("tests/lua/wow-stub.lua", "utf8");
const core = fs.readFileSync("addon/ForeverCrafter/Core.lua", "utf8");

const entry = (p10: number, market: number | null = null): PriceEntry => ({ min: p10 - 10, p10, median: p10 + 50, quantity: 843, listings: 37, market, trend: null });
export const fixture: AddonExportInput = {
  writtenAt: 1764450120,
  refreshMinutes: 60,
  region: "eu",
  build: "1.60.1.71139",
  preferred: 111,
  houses: [{ id: 111, name: "Alliance Auction House", faction: "Alliance", ruleset: "Normal", fetchedAt: 1764450000, prices: { "2589": entry(1250, 1320), "2996": entry(400) } }],
};

interface BootOpts {
  data?: string;
  craftprofit?: string | false;
  /** Lua run after MakeCraftProfit and before Core.lua (to break or reconfigure the fake) */
  before?: string;
  /** null = the client has not named the faction yet (UnitFactionGroup returns nil) */
  faction?: string | null;
  rules?: Record<number, boolean>;
  now?: number;
}

export function boot(o: BootOpts = {}): LuaVm {
  const L = newLua();
  const faction = o.faction === null ? "nil" : `"${o.faction ?? "Alliance"}"`;
  L.run(`__now = ${o.now ?? 1764453600}; __faction = ${faction}; __rules = { ${Object.entries(o.rules ?? {}).map(([k, v]) => `[${k}] = ${v}`).join(", ")} }`);
  L.run(stub, "wow-stub.lua");
  if (o.craftprofit !== false) L.run(`MakeCraftProfit("${o.craftprofit ?? "0.5.15"}")`);
  if (o.before) L.run(o.before, "before");
  L.run(o.data ?? renderDataLua(fixture), "Data.lua");
  L.run(core, "Core.lua");
  L.run(`ForeverCrafter:HandleEvent("ADDON_LOADED", "ForeverCrafter"); ForeverCrafter:HandleEvent("PLAYER_LOGIN")`);
  return L;
}

const CONNECTED = "Forever Crafter: 2 prices for Alliance · Normal (house 111), 60 min old. CraftProfit source: Forever Crafter.";

describe("Core.lua: data and prices", () => {
  it("loads the data, picks the preferred house and counts prices", () => {
    const L = boot();
    expect(L.get("ForeverCrafter.houseId")).toBe(111);
    expect(L.get("ForeverCrafter.count")).toBe(2);
    expect(L.get("ForeverCrafter.db.basis")).toBe("p10");
  });
  it("returns prices by basis and falls back from market 0 to p10", () => {
    const L = boot();
    L.run(`__p = { ForeverCrafter:Price(2589, "p10"), ForeverCrafter:Price(2589, "min"), ForeverCrafter:Price(2589, "market"), ForeverCrafter:Price(2996, "market"), ForeverCrafter:Price(999, "p10") }`);
    expect(L.get("__p")).toEqual([1250, 1240, 1320, 400]);
    L.run(`__none = ForeverCrafter:Price(999, "p10") == nil`);
    expect(L.get("__none")).toBe(true);
  });
  it("reports no-data when ForeverCrafterData is missing or the wrong version", () => {
    for (const data of ["", "ForeverCrafterData = { version = 2 }"]) {
      const L = boot({ data });
      expect(L.get("ForeverCrafter.state")).toBe("no-data");
      expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: no price data. Is the app's server running and WOW_ADDONS_DIR set? Then /reload.");
      L.run(`__avail = CraftProfit.Sources.byKey.fc:IsAvailable()`);
      expect(L.get("__avail")).toBe(false);
    }
  });
});

describe("Core.lua: CraftProfit connection", () => {
  it("registers as CraftProfit source fc first in AUTO_ORDER and reports connected", () => {
    const L = boot();
    expect(L.get("CraftProfit.Sources.AUTO_ORDER.1")).toBe("fc");
    expect(L.get("CraftProfit.Sources.byKey.fc.name")).toBe("Forever Crafter");
    L.run(`__cost = CraftProfit.Sources.byKey.fc:GetCostPrice(2589); __sale = CraftProfit.Sources.byKey.fc:GetSalePrice(2996); __age = CraftProfit.Sources.byKey.fc:GetAge(2589)`);
    expect(L.get("__cost")).toBe(1250);
    expect(L.get("__sale")).toBe(400);
    expect(L.get("__age")).toBe(3600);
    expect(L.get("ForeverCrafter.state")).toBe("connected");
    expect(L.get("ForeverCrafter.detail")).toBe(CONNECTED);
  });
  it("reports not-selected when CraftProfit resolves another source", () => {
    const L = boot({
      before: `CraftProfit.Sources:Register({ key = "auctionator", name = "Auctionator", IsAvailable = function() return true end, HasData = function() return true end }); CraftProfit.settings.source = "auctionator"`,
    });
    expect(L.get("ForeverCrafter.state")).toBe("not-selected");
    expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: 2 prices for Alliance · Normal (house 111), 60 min old. CraftProfit is using Auctionator; type /cf source fc to switch.");
  });
  it("reports api-changed when the registry is missing", () => {
    const L = boot({ before: `CraftProfit.Sources = nil` });
    expect(L.get("ForeverCrafter.state")).toBe("api-changed");
    expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: CraftProfit 0.5.15 changed its price-source API; prices are not connected. Tested with 0.5.15.");
  });
  it("reports api-changed when registration throws, without raising", () => {
    const L = boot({ before: `CraftProfit.Sources.Register = function() error("boom") end` });
    expect(L.get("ForeverCrafter.state")).toBe("api-changed");
  });
  it("reports no-craftprofit when the global is absent", () => {
    const L = boot({ craftprofit: false });
    expect(L.get("ForeverCrafter.state")).toBe("no-craftprofit");
    expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: CraftProfit is not installed; nothing to show prices in.");
  });
  it("SetBasis saves and fires PRICES_UPDATED; a bad basis is ignored", () => {
    const L = boot();
    L.run(`ForeverCrafter:SetBasis("min")`);
    expect(L.get("ForeverCrafter.db.basis")).toBe("min");
    expect(L.get("__fired.1")).toEqual(["PRICES_UPDATED", "fc"]);
    L.run(`__ok = ForeverCrafter:SetBasis("bogus")`);
    expect(L.get("__ok")).toBe(false);
    expect(L.get("ForeverCrafter.db.basis")).toBe("min");
    L.run(`__cost = CraftProfit.Sources.byKey.fc:GetCostPrice(2589)`);
    expect(L.get("__cost")).toBe(1240);
  });
});

describe("Core.lua: house and age checks", () => {
  it("reports wrong-house for a Horde PvP character but still uses the preferred house", () => {
    const L = boot({ faction: "Horde", rules: { 1: true } });
    expect(L.get("ForeverCrafter.state")).toBe("wrong-house");
    expect(L.get("ForeverCrafter.houseId")).toBe(111);
    expect(String(L.get("ForeverCrafter.detail"))).toContain("data is for Alliance · Normal but this character is Horde · PvP");
  });
  it("matches a house with unknown ruleset on faction alone", () => {
    const L = boot({ data: renderDataLua({ ...fixture, preferred: 119, houses: [{ ...fixture.houses[0], id: 119, ruleset: null }] }), rules: { 2: true } });
    expect(L.get("ForeverCrafter.state")).toBe("connected");
    expect(L.get("ForeverCrafter.houseId")).toBe(119);
    expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: 2 prices for Alliance (house 119), 60 min old. CraftProfit source: Forever Crafter.");
  });
  it("maps the RPPvP rules to the file's RP-PvP spelling", () => {
    const L = boot({ data: renderDataLua({ ...fixture, houses: [{ ...fixture.houses[0], ruleset: "RP-PvP" }] }), rules: { 1: true, 2: true } });
    expect(L.get("ForeverCrafter.state")).toBe("connected");
  });
  it("reports stale after 3 × refreshMinutes", () => {
    const L = boot({ now: 1764450000 + 3 * 3600 + 1 });
    expect(L.get("ForeverCrafter.state")).toBe("stale");
    expect(L.get("ForeverCrafter.detail")).toBe("Forever Crafter: 2 prices for Alliance · Normal (house 111), 180 min old. CraftProfit source: Forever Crafter. (stale)");
  });
  it("treats refreshMinutes 0 (manual refresh) as 60 for the stale rule", () => {
    const L = boot({ data: renderDataLua({ ...fixture, refreshMinutes: 0 }), now: 1764450000 + 2 * 3600 });
    expect(L.get("ForeverCrafter.state")).toBe("connected");
  });
  it("clamps a negative age to 0", () => {
    const L = boot({ now: 1764449000 });
    L.run(`__age = ForeverCrafter:Age()`);
    expect(L.get("__age")).toBe(0);
    expect(L.get("ForeverCrafter.state")).toBe("connected");
  });
});

describe("Core.lua: /fc commands", () => {
  it("/fc prints the status line and the basis", () => {
    const L = boot();
    L.run(`SlashCmdList.FOREVERCRAFTER(""); __n = #__chat`);
    const n = L.get("__n") as number;
    expect(L.get(`__chat.${n - 1}`)).toBe(CONNECTED);
    expect(L.get(`__chat.${n}`)).toBe("Basis: p10 · Data written 58 min ago · CraftProfit 0.5.15 (tested with 0.5.15)");
  });
  it("/fc basis min switches and /fc basis bogus complains", () => {
    const L = boot();
    L.run(`SlashCmdList.FOREVERCRAFTER("basis min"); SlashCmdList.FOREVERCRAFTER("basis bogus"); __n = #__chat`);
    const n = L.get("__n") as number;
    expect(L.get("ForeverCrafter.db.basis")).toBe("min");
    expect(L.get(`__chat.${n - 1}`)).toBe("Forever Crafter: price basis is now min.");
    expect(L.get(`__chat.${n}`)).toBe("Forever Crafter: basis must be min, p10 or market.");
  });
  it("/fc help lists the commands", () => {
    const L = boot();
    L.run(`SlashCmdList.FOREVERCRAFTER("help"); __n = #__chat`);
    const n = L.get("__n") as number;
    expect(String(L.get(`__chat.${n}`))).toContain("/fc basis");
  });
});

describe("Core.lua: profession window badge", () => {
  const openProfessions = (L: LuaVm) =>
    L.run(`CreateFrame("Frame", "ProfessionsFrame"); ForeverCrafter:HandleEvent("ADDON_LOADED", "Blizzard_Professions"); ProfessionsFrame:RunHooks("OnShow")`);
  it("creates the badge when Blizzard_Professions loads and colours it green when connected", () => {
    const L = boot();
    openProfessions(L);
    expect(L.get("__frames.ForeverCrafterBadge.parent.name")).toBe("ProfessionsFrame");
    expect(L.get("__frames.ForeverCrafterBadge.text.text")).toBe("Forever Crafter · 60 min");
    expect(L.get("__frames.ForeverCrafterBadge.text.color")).toEqual([0.3, 0.9, 0.3]);
    expect(L.get("__frames.ForeverCrafterBadge.shown")).toBe(true);
  });
  it("colours the badge orange when stale and red without data", () => {
    const stale = boot({ now: 1764450000 + 4 * 3600 });
    openProfessions(stale);
    expect(stale.get("__frames.ForeverCrafterBadge.text.color")).toEqual([1, 0.6, 0.1]);
    const none = boot({ data: "" });
    openProfessions(none);
    expect(none.get("__frames.ForeverCrafterBadge.text.text")).toBe("Forever Crafter");
    expect(none.get("__frames.ForeverCrafterBadge.text.color")).toEqual([0.9, 0.3, 0.3]);
  });
  it("hides the badge when CraftProfit is absent", () => {
    const L = boot({ craftprofit: false });
    openProfessions(L);
    expect(L.get("__frames.ForeverCrafterBadge.shown")).toBe(false);
  });
  it("re-evaluates the age each time the window opens", () => {
    const L = boot();
    openProfessions(L);
    L.run(`__now = __now + 1800; ProfessionsFrame:RunHooks("OnShow")`);
    expect(L.get("__frames.ForeverCrafterBadge.text.text")).toBe("Forever Crafter · 90 min");
  });
});

describe("Core.lua: WoW Forever client quirks", () => {
  it("does not report wrong-house while the client has not named the faction yet, and re-matches later", () => {
    const L = boot({ faction: null });
    expect(L.get("ForeverCrafter.state")).toBe("connected");
    expect(L.get("ForeverCrafter.houseId")).toBe(111);
    L.run(`__faction = "Horde"; ForeverCrafter:Evaluate()`);
    expect(L.get("ForeverCrafter.state")).toBe("wrong-house");
    L.run(`__faction = "Alliance"; ForeverCrafter:Evaluate()`);
    expect(L.get("ForeverCrafter.state")).toBe("connected");
  });
  it("adopts a SavedVariables table that the client sets after ADDON_LOADED", () => {
    const L = boot();
    L.run(`__isnil = rawget(_G, "ForeverCrafterDB") == nil`);
    expect(L.get("__isnil")).toBe(true);
    L.run(`ForeverCrafterDB = { basis = "market" }; ForeverCrafter:HandleEvent("ADDON_LOADED", "SomeOtherAddon")`);
    expect(L.get("ForeverCrafter.db.basis")).toBe("market");
    L.run(`__cost = CraftProfit.Sources.byKey.fc:GetCostPrice(2589)`);
    expect(L.get("__cost")).toBe(1320);
  });
  it("keeps a basis chosen this session when the saved table arrives late", () => {
    const L = boot();
    L.run(`ForeverCrafter:SetBasis("min"); ForeverCrafterDB = { basis = "market" }; ForeverCrafter:HandleEvent("PLAYER_LOGOUT")`);
    expect(L.get("ForeverCrafterDB.basis")).toBe("min");
  });
  it("assigns the global at PLAYER_LOGOUT when the client never provided one", () => {
    const L = boot();
    L.run(`ForeverCrafter:SetBasis("min"); ForeverCrafter:HandleEvent("PLAYER_LOGOUT")`);
    expect(L.get("ForeverCrafterDB.basis")).toBe("min");
  });
});
