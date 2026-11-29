import type { HouseInfo } from "./types.ts";

/**
 * WoW: Forever has no realms. Each region has four rulesets (PvP, Normal, Roleplay, Roleplay-PvP) and every
 * ruleset has its own Alliance, Horde and Blackwater (neutral) auction house. The API lists 15 houses with
 * repeated names and ignores the ruleset in the request path, so only the house id tells the markets apart.
 *
 * Mapping from the community (forever-prices README, Nov 2026) and our own checks:
 *  - 110/113/116 PvP: confirmed by the community.
 *  - 111/114/117 Normal (PvE): confirmed on 2026-11-23 by matching in-game prices against snapshots.
 *  - 112/115/118: return no auctions at all; probably a reserved slot.
 *  - 119–121 and 123–125: Roleplay and Roleplay-PvP, but which is which is not known yet.
 */
export type Ruleset = "PvP" | "Normal" | "RP" | "RP-PvP";

export interface HouseGroup {
  /** Ruleset the group belongs to; null when it is not known */
  ruleset: Ruleset | null;
  /** True when the ruleset assignment was verified, not inferred */
  confirmed: boolean;
  /** True for the group that has never had any auctions */
  unused: boolean;
}

const PVP: HouseGroup = { ruleset: "PvP", confirmed: true, unused: false };
const NORMAL: HouseGroup = { ruleset: "Normal", confirmed: true, unused: false };
const UNUSED: HouseGroup = { ruleset: null, confirmed: false, unused: true };
const RP_UNKNOWN: HouseGroup = { ruleset: null, confirmed: false, unused: false };

const GROUPS: Record<number, HouseGroup> = {
  110: PVP,
  113: PVP,
  116: PVP,
  111: NORMAL,
  114: NORMAL,
  117: NORMAL,
  112: UNUSED,
  115: UNUSED,
  118: UNUSED,
  119: RP_UNKNOWN,
  120: RP_UNKNOWN,
  121: RP_UNKNOWN,
  123: RP_UNKNOWN,
  124: RP_UNKNOWN,
  125: RP_UNKNOWN,
};

export function houseGroup(id: number): HouseGroup | null {
  return GROUPS[id] ?? null;
}

export function isUnusedHouse(id: number): boolean {
  return GROUPS[id]?.unused ?? false;
}

export const RULESET_LABEL: Record<Ruleset, string> = {
  PvP: "PvP",
  Normal: "Normal (PvE)",
  RP: "Roleplay",
  "RP-PvP": "Roleplay-PvP",
};

/** Short ruleset text for a house id: "Normal (PvE)", "PvP", "RP or RP-PvP?", "unused", or null if unknown. */
export function rulesetLabel(id: number): string | null {
  const g = GROUPS[id];
  if (!g) return null;
  if (g.unused) return "unused";
  if (g.ruleset) return RULESET_LABEL[g.ruleset];
  return "RP or RP-PvP?";
}

function factionLabel(h: HouseInfo): string | null {
  switch (h.faction) {
    case "Alliance":
      return "Alliance";
    case "Horde":
      return "Horde";
    case "Neutral":
      return "Blackwater";
    default:
      return null;
  }
}

/** "Alliance · Normal (PvE)" when the group is known, otherwise the name the API gave. */
export function houseLabel(h: HouseInfo): string {
  const ruleset = rulesetLabel(h.id);
  const faction = factionLabel(h);
  if (!ruleset || !faction) return h.name;
  return `${faction} · ${ruleset}`;
}

/** Which tracked house to select when the user has not chosen one: Normal first, then any confirmed group, then the first. */
export function preferredHouse(ids: number[]): number | null {
  if (!ids.length) return null;
  return ids.find((id) => GROUPS[id]?.ruleset === "Normal") ?? ids.find((id) => GROUPS[id]?.confirmed) ?? ids[0];
}
