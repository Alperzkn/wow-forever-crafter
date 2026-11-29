import { describe, expect, it } from "vitest";
import { houseGroup, houseLabel, isUnusedHouse, preferredHouse } from "../shared/houses.ts";
import type { HouseInfo } from "../shared/types.ts";

const alliance = (id: number): HouseInfo => ({ id, name: "Alliance Auction House", faction: "Alliance" });
const horde = (id: number): HouseInfo => ({ id, name: "Horde Auction House", faction: "Horde" });
const neutral = (id: number): HouseInfo => ({ id, name: "Blackwater Auction House", faction: "Neutral" });

describe("houseGroup", () => {
  it("maps the confirmed PvP and Normal groups", () => {
    expect(houseGroup(110)).toMatchObject({ ruleset: "PvP", confirmed: true });
    expect(houseGroup(113)).toMatchObject({ ruleset: "PvP", confirmed: true });
    expect(houseGroup(116)).toMatchObject({ ruleset: "PvP", confirmed: true });
    expect(houseGroup(111)).toMatchObject({ ruleset: "Normal", confirmed: true });
    expect(houseGroup(114)).toMatchObject({ ruleset: "Normal", confirmed: true });
    expect(houseGroup(117)).toMatchObject({ ruleset: "Normal", confirmed: true });
  });

  it("marks the empty group as unused and the RP groups as unconfirmed", () => {
    expect(isUnusedHouse(112)).toBe(true);
    expect(isUnusedHouse(115)).toBe(true);
    expect(isUnusedHouse(118)).toBe(true);
    expect(isUnusedHouse(111)).toBe(false);
    expect(houseGroup(119)).toMatchObject({ confirmed: false });
    expect(houseGroup(123)).toMatchObject({ confirmed: false });
    expect(houseGroup(999)).toBeNull();
  });
});

describe("houseLabel", () => {
  it("names the faction and ruleset so repeated house names are distinguishable", () => {
    expect(houseLabel(alliance(111))).toBe("Alliance · Normal (PvE)");
    expect(houseLabel(alliance(110))).toBe("Alliance · PvP");
    expect(houseLabel(horde(114))).toBe("Horde · Normal (PvE)");
    expect(houseLabel(neutral(116))).toBe("Blackwater · PvP");
  });

  it("flags unconfirmed and unused groups", () => {
    expect(houseLabel(alliance(119))).toBe("Alliance · RP or RP-PvP?");
    expect(houseLabel(alliance(112))).toBe("Alliance · unused");
  });

  it("falls back to the API name for unknown ids", () => {
    expect(houseLabel({ id: 200, name: "Mystery House", faction: "Unknown" })).toBe("Mystery House");
  });
});

describe("preferredHouse", () => {
  it("prefers a Normal (PvE) house, then any confirmed one, then the first", () => {
    expect(preferredHouse([110, 119, 111])).toBe(111);
    expect(preferredHouse([119, 110])).toBe(110);
    expect(preferredHouse([123, 119])).toBe(123);
    expect(preferredHouse([])).toBeNull();
  });
});
