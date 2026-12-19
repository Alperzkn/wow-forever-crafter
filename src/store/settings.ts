import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { PriceBasis } from "@shared/profit.ts";
import type { CharacterProfession } from "@shared/types.ts";

export type Page = "crafting" | "prices" | "market" | "shopping" | "character" | "settings" | "item";
export type SortKey = "profit" | "margin" | "cost" | "sell" | "name" | "skill" | "listings" | "typical";

export interface CraftingFilters {
  profession: number | "all";
  search: string;
  onlyKnown: boolean;
  hideIncomplete: boolean;
  /** Minimum profit per craft in copper */
  minProfit: number;
  sort: { key: SortKey; dir: "asc" | "desc" };
}

export interface CharacterState {
  name: string;
  surname: string;
  fetchedAt: string;
  professions: CharacterProfession[];
}

export interface ShoppingEntry {
  spellId: number;
  times: number;
}

export interface MarketFilters {
  profession: number | "all";
  onlyKnown: boolean;
}

interface SettingsState {
  page: Page;
  /** Item shown on the Item page */
  itemPage: number | null;
  /** Where "Back" on the Item page returns to */
  previousPage: Page;
  market: MarketFilters;
  theme: "dark" | "light";
  houseId: number | null;
  basis: PriceBasis;
  ahCutPct: number;
  /** Per-unit vendor price overrides (copper) */
  vendorOverrides: Record<number, number>;
  vendorAdded: number[];
  vendorRemoved: number[];
  crafting: CraftingFilters;
  pricesSearch: string;
  pricesReagentsOnly: boolean;
  character: CharacterState | null;
  shopping: ShoppingEntry[];

  setPage: (p: Page) => void;
  openItem: (id: number) => void;
  goBack: () => void;
  setMarket: (patch: Partial<MarketFilters>) => void;
  toggleTheme: () => void;
  setHouse: (id: number | null) => void;
  setBasis: (b: PriceBasis) => void;
  setAhCut: (pct: number) => void;
  setCrafting: (patch: Partial<CraftingFilters>) => void;
  setSort: (key: SortKey) => void;
  setPricesSearch: (s: string) => void;
  setPricesReagentsOnly: (v: boolean) => void;
  setVendorOverride: (itemId: number, copper: number | null) => void;
  addVendorItem: (itemId: number) => void;
  removeVendorItem: (itemId: number) => void;
  resetVendorList: () => void;
  setCharacter: (c: CharacterState | null) => void;
  addToShopping: (spellId: number, times?: number) => void;
  setShoppingTimes: (spellId: number, times: number) => void;
  removeFromShopping: (spellId: number) => void;
  clearShopping: () => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      page: "crafting",
      itemPage: null,
      previousPage: "crafting",
      market: { profession: "all", onlyKnown: false },
      theme: "dark",
      houseId: null,
      basis: "p10",
      ahCutPct: 5,
      vendorOverrides: {},
      vendorAdded: [],
      vendorRemoved: [],
      crafting: {
        profession: "all",
        search: "",
        onlyKnown: false,
        hideIncomplete: true,
        minProfit: 0,
        sort: { key: "profit", dir: "desc" },
      },
      pricesSearch: "",
      pricesReagentsOnly: false,
      character: null,
      shopping: [],

      setPage: (page) => set({ page }),
      openItem: (itemPage) => set((s) => ({ page: "item", itemPage, previousPage: s.page === "item" ? s.previousPage : s.page })),
      goBack: () => set((s) => ({ page: s.previousPage })),
      setMarket: (patch) => set((s) => ({ market: { ...s.market, ...patch } })),
      toggleTheme: () => set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),
      setHouse: (houseId) => set({ houseId }),
      setBasis: (basis) => set({ basis }),
      setAhCut: (ahCutPct) => set({ ahCutPct: Math.min(100, Math.max(0, ahCutPct)) }),
      setCrafting: (patch) => set((s) => ({ crafting: { ...s.crafting, ...patch } })),
      setSort: (key) =>
        set((s) => {
          const same = s.crafting.sort.key === key;
          const dir = same ? (s.crafting.sort.dir === "desc" ? "asc" : "desc") : key === "name" ? "asc" : "desc";
          return { crafting: { ...s.crafting, sort: { key, dir } } };
        }),
      setPricesSearch: (pricesSearch) => set({ pricesSearch }),
      setPricesReagentsOnly: (pricesReagentsOnly) => set({ pricesReagentsOnly }),
      setVendorOverride: (itemId, copper) =>
        set((s) => {
          const next = { ...s.vendorOverrides };
          if (copper == null) delete next[itemId];
          else next[itemId] = copper;
          return { vendorOverrides: next };
        }),
      addVendorItem: (itemId) =>
        set((s) => ({
          vendorAdded: s.vendorAdded.includes(itemId) ? s.vendorAdded : [...s.vendorAdded, itemId],
          vendorRemoved: s.vendorRemoved.filter((i) => i !== itemId),
        })),
      removeVendorItem: (itemId) =>
        set((s) => ({
          vendorAdded: s.vendorAdded.filter((i) => i !== itemId),
          vendorRemoved: s.vendorRemoved.includes(itemId) ? s.vendorRemoved : [...s.vendorRemoved, itemId],
        })),
      resetVendorList: () => set({ vendorAdded: [], vendorRemoved: [], vendorOverrides: {} }),
      setCharacter: (character) => set({ character }),
      addToShopping: (spellId, times = 1) =>
        set((s) => {
          const existing = s.shopping.find((e) => e.spellId === spellId);
          if (existing) return { shopping: s.shopping.map((e) => (e.spellId === spellId ? { ...e, times: e.times + times } : e)) };
          return { shopping: [...s.shopping, { spellId, times }] };
        }),
      setShoppingTimes: (spellId, times) =>
        set((s) => ({ shopping: s.shopping.map((e) => (e.spellId === spellId ? { ...e, times: Math.max(1, Math.floor(times) || 1) } : e)) })),
      removeFromShopping: (spellId) => set((s) => ({ shopping: s.shopping.filter((e) => e.spellId !== spellId) })),
      clearShopping: () => set({ shopping: [] }),
    }),
    {
      name: "wow-forever-crafter",
      version: 3,
      // v2 (Dec 2026): the Prices page shows every traded item by default; the reagents-only filter is opt-in.
      // v3 (Dec 2026): Item and Market pages; new fields take their defaults from the merge.
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Record<string, unknown>;
        return version < 2 ? { ...state, pricesReagentsOnly: false } : state;
      },
    },
  ),
);
