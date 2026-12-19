import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AddonStatus,
  AnalysisRequest,
  CharacterProfessionsResponse,
  HistoryRange,
  HouseInfo,
  ItemAnalysis,
  ItemDetails,
  ItemHistoryResponse,
  ItemInfo,
  ItemsFile,
  MarketResponse,
  PricesResponse,
  Recipe,
  RecipeData,
  RecipeTiming,
  StatusResponse,
} from "@shared/types.ts";
import { useShallow } from "zustand/react/shallow";
import { useSettings } from "@/store/settings";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `${res.status} ${res.statusText}`;
    throw new ApiError(msg, res.status);
  }
  return body as T;
}

export const api = {
  status: () => request<StatusResponse>("/api/status"),
  houses: (refresh = false) => request<{ houses: HouseInfo[]; tracked: number[] }>(`/api/houses${refresh ? "?refresh=1" : ""}`),
  setTracked: (houseIds: number[]) => request<{ tracked: number[] }>("/api/tracked", { method: "PUT", body: JSON.stringify({ houseIds }) }),
  refresh: (house?: number) => request<unknown>(`/api/refresh${house ? `?house=${house}` : ""}`, { method: "POST" }),
  prices: (house: number) => request<PricesResponse>(`/api/prices?house=${house}`),
  itemHistory: (house: number, item: number, range: HistoryRange) => request<ItemHistoryResponse>(`/api/item/${item}/history?house=${house}&range=${range}`),
  itemAnalysis: (house: number, item: number) => request<ItemAnalysis>(`/api/item/${item}/analysis?house=${house}`),
  recipeTiming: (house: number, spellId: number, body: AnalysisRequest) =>
    request<RecipeTiming>(`/api/recipe/${spellId}/timing?house=${house}`, { method: "POST", body: JSON.stringify(body) }),
  market: (house: number, body: AnalysisRequest) => request<MarketResponse>(`/api/market?house=${house}`, { method: "POST", body: JSON.stringify(body) }),
  recipes: () => request<RecipeData>("/api/recipes"),
  items: () => request<ItemsFile>("/api/items"),
  item: (id: number) => request<ItemDetails>(`/api/item/${id}`),
  importRecipes: () => request<unknown>("/api/recipes/import", { method: "POST" }),
  /** Rewrites the in-game addon's Data.lua from the current snapshot (no new fetch). */
  addonWrite: () => request<AddonStatus>("/api/addon/write", { method: "POST" }),
  vendorReagents: () => request<{ itemIds: number[] }>("/api/vendor-reagents"),
  character: (name: string, surname: string) =>
    request<CharacterProfessionsResponse>(`/api/character/professions?name=${encodeURIComponent(name)}&surname=${encodeURIComponent(surname)}`),
};

export function useStatus() {
  return useQuery({
    queryKey: ["status"],
    queryFn: api.status,
    refetchInterval: (q) => (q.state.data?.importing || q.state.data?.refreshing ? 2000 : 30_000),
  });
}

export function useHouses() {
  return useQuery({ queryKey: ["houses"], queryFn: () => api.houses(), staleTime: 10 * 60_000, retry: false });
}

export function useRecipes() {
  return useQuery({ queryKey: ["recipes"], queryFn: api.recipes, staleTime: Infinity, retry: false });
}

export function useItems() {
  const q = useQuery({ queryKey: ["items"], queryFn: api.items, staleTime: Infinity, retry: false });
  const map = useMemo(() => {
    const m = new Map<number, ItemInfo>();
    for (const [id, name, quality, itemLevel, buyPrice, sellPrice, vendorStack, icon] of q.data?.items ?? []) {
      m.set(id, { id, name, quality, itemLevel, buyPrice, sellPrice, vendorStack, icon: icon || null });
    }
    return m;
  }, [q.data]);
  return { ...q, map };
}

/** Tooltip record for one item; fetched on first hover and kept for the session. */
export function useItemDetails(id: number | null, enabled = true) {
  return useQuery({
    queryKey: ["item", id],
    queryFn: () => api.item(id!),
    enabled: enabled && id != null,
    staleTime: Infinity,
    retry: false,
  });
}

/** Which recipes make an item and which use it as a reagent. */
export function useItemRecipeIndex() {
  const recipes = useRecipes();
  return useMemo(() => {
    const byProduct = new Map<number, Recipe[]>();
    const byReagent = new Map<number, Recipe[]>();
    const add = (m: Map<number, Recipe[]>, id: number, r: Recipe) => {
      const list = m.get(id);
      if (list) list.push(r);
      else m.set(id, [r]);
    };
    for (const r of recipes.data?.recipes ?? []) {
      if (r.productId) add(byProduct, r.productId, r);
      for (const g of r.reagents) add(byReagent, g.itemId, r);
    }
    return { byProduct, byReagent };
  }, [recipes.data]);
}

export function usePrices() {
  const houseId = useSettings((s) => s.houseId);
  return useQuery({
    queryKey: ["prices", houseId],
    queryFn: () => api.prices(houseId!),
    enabled: houseId != null,
    refetchInterval: 5 * 60_000,
  });
}

export function useItemHistory(itemId: number | null, range: HistoryRange) {
  const houseId = useSettings((s) => s.houseId);
  return useQuery({
    queryKey: ["item-history", houseId, itemId, range],
    queryFn: () => api.itemHistory(houseId!, itemId!, range),
    enabled: houseId != null && itemId != null,
    staleTime: 5 * 60_000,
  });
}

export function useItemAnalysis(itemId: number | null) {
  const houseId = useSettings((s) => s.houseId);
  return useQuery({
    queryKey: ["item-analysis", houseId, itemId],
    queryFn: () => api.itemAnalysis(houseId!, itemId!),
    enabled: houseId != null && itemId != null,
    staleTime: 5 * 60_000,
  });
}

/**
 * The pricing inputs the analysis endpoints need, taken from the browser's settings.
 * `ready` is false until items, vendor defaults and recipes have loaded, so the server sees one body per page load
 * instead of one per partially loaded state (each distinct body is a full market computation on the server).
 */
export function useAnalysisRequest(): { body: AnalysisRequest; ready: boolean } {
  const basis = useSettings((s) => s.basis);
  const cut = useSettings((s) => s.ahCutPct);
  const vendor = useVendorPrices();
  const recipes = useRecipes();
  const known = useKnownRecipes();
  return useMemo(() => {
    const body: AnalysisRequest = { basis, cut, vendor: vendor.prices };
    if (known.hasCharacter) body.knownRecipes = (recipes.data?.recipes ?? []).filter(known.isKnown).map((r) => r.spellId);
    return { body, ready: vendor.ready && recipes.data != null };
  }, [basis, cut, vendor.prices, vendor.ready, recipes.data, known]);
}

export function useRecipeTiming(spellId: number | null) {
  const houseId = useSettings((s) => s.houseId);
  const { body, ready } = useAnalysisRequest();
  return useQuery({
    queryKey: ["timing", houseId, spellId, body],
    queryFn: () => api.recipeTiming(houseId!, spellId!, body),
    enabled: ready && houseId != null && spellId != null,
    staleTime: 5 * 60_000,
  });
}

export function useMarket() {
  const houseId = useSettings((s) => s.houseId);
  const { body, ready } = useAnalysisRequest();
  return useQuery({
    queryKey: ["market", houseId, body],
    queryFn: () => api.market(houseId!, body),
    enabled: ready && houseId != null,
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  });
}

export function useRefresh() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (house?: number) => api.refresh(house),
    onSettled: () => {
      for (const key of ["status", "prices", "history", "item-history", "item-analysis", "timing", "market"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

/**
 * Per-unit vendor prices for reagents a vendor sells: the server's starter list,
 * plus/minus the user's edits, priced from ItemSparse BuyPrice unless overridden.
 */
export function useVendorPrices() {
  const { map: items, data: itemsData } = useItems();
  const defaults = useQuery({ queryKey: ["vendor-reagents"], queryFn: api.vendorReagents, staleTime: Infinity });
  const { vendorAdded, vendorRemoved, vendorOverrides } = useSettings(
    useShallow((s) => ({ vendorAdded: s.vendorAdded, vendorRemoved: s.vendorRemoved, vendorOverrides: s.vendorOverrides })),
  );
  return useMemo(() => {
    const ids = new Set([...(defaults.data?.itemIds ?? []), ...vendorAdded]);
    for (const id of vendorRemoved) ids.delete(id);
    const prices: Record<number, number> = {};
    for (const id of ids) {
      const override = vendorOverrides[id];
      if (override != null) {
        prices[id] = override;
        continue;
      }
      const item = items.get(id);
      if (item && item.buyPrice > 0) prices[id] = item.buyPrice / Math.max(1, item.vendorStack);
    }
    // ready: the server's default list and the item table (for buy prices) have both arrived
    return { ids: [...ids], prices, ready: defaults.data != null && itemsData != null };
  }, [defaults.data, vendorAdded, vendorRemoved, vendorOverrides, items, itemsData]);
}

export function useRecipeIndex() {
  const recipes = useRecipes();
  return useMemo(() => {
    const bySpell = new Map<number, Recipe>();
    const reagentIds = new Set<number>();
    for (const r of recipes.data?.recipes ?? []) {
      bySpell.set(r.spellId, r);
      for (const g of r.reagents) reagentIds.add(g.itemId);
      if (r.productId) reagentIds.add(r.productId);
    }
    const professions = new Map((recipes.data?.professions ?? []).map((p) => [p.id, p]));
    return { bySpell, reagentIds, professions };
  }, [recipes.data]);
}

/** Which recipes the saved character knows, matched by id and by name. */
export function useKnownRecipes() {
  const character = useSettings((s) => s.character);
  return useMemo(() => {
    const ids = new Set<number>();
    const names = new Set<string>();
    for (const p of character?.professions ?? []) {
      for (const r of p.knownRecipes) {
        ids.add(r.id);
        names.add(r.name.toLowerCase());
      }
    }
    const isKnown = (r: Recipe) => ids.has(r.spellId) || names.has(r.name.toLowerCase());
    return { hasCharacter: !!character, isKnown, count: ids.size };
  }, [character]);
}
