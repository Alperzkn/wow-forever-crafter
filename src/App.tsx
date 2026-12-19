import { useEffect } from "react";
import { Coins, Hammer, Moon, RefreshCw, ScrollText, Settings, ShoppingCart, Sun, TrendingUp, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { houseLabel, preferredHouse } from "@shared/houses.ts";
import { useHouses, useRefresh, useStatus } from "@/lib/api";
import { timeAgo } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useSettings, type Page } from "@/store/settings";
import { CraftingPage } from "@/pages/crafting";
import { PricesPage } from "@/pages/prices";
import { ShoppingPage } from "@/pages/shopping";
import { CharacterPage } from "@/pages/character";
import { SettingsPage } from "@/pages/settings";
import { ItemPage } from "@/pages/item";

const NAV: { page: Page; label: string; icon: typeof Hammer }[] = [
  { page: "crafting", label: "Crafting", icon: Hammer },
  { page: "prices", label: "Prices", icon: Coins },
  { page: "market", label: "Market", icon: TrendingUp },
  { page: "shopping", label: "Shopping list", icon: ShoppingCart },
  { page: "character", label: "Character", icon: User },
  { page: "settings", label: "Settings", icon: Settings },
];

function HouseSwitcher() {
  const status = useStatus();
  const houses = useHouses();
  const { houseId, setHouse } = useSettings();
  const refresh = useRefresh();
  const tracked = status.data?.tracked ?? [];

  // Pick a tracked house automatically: the Normal (PvE) one if there is one
  useEffect(() => {
    if (houseId == null && tracked.length) setHouse(preferredHouse(tracked.map((t) => t.id)));
  }, [houseId, tracked, setHouse]);

  if (!tracked.length) return null;
  const current = tracked.find((t) => t.id === houseId);
  const nameOf = (id: number) => {
    const info = houses.data?.houses.find((h) => h.id === id);
    if (info) return houseLabel(info);
    return tracked.find((t) => t.id === id)?.name ?? `House ${id}`;
  };

  return (
    <div className="flex items-center gap-2">
      <Select value={houseId != null ? String(houseId) : undefined} onValueChange={(v) => setHouse(Number(v))}>
        <SelectTrigger size="sm" className="w-auto min-w-56">
          <SelectValue placeholder="Auction house" />
        </SelectTrigger>
        <SelectContent>
          {tracked.map((t) => (
            <SelectItem key={t.id} value={String(t.id)}>
              {nameOf(t.id)} <span className="text-muted-foreground">#{t.id}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={!status.data?.configured || refresh.isPending || status.data?.refreshing}
            onClick={() => houseId != null && refresh.mutate(houseId)}
            aria-label="Refresh prices now"
          >
            <RefreshCw className={cn((refresh.isPending || status.data?.refreshing) && "animate-spin")} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {current?.fetchedAt ? `Prices from ${timeAgo(current.fetchedAt)}` : "No snapshot yet"}
          {current?.error ? ` · last error: ${current.error}` : ""}
        </TooltipContent>
      </Tooltip>
      <span className="text-muted-foreground hidden text-xs lg:inline">{current?.fetchedAt ? timeAgo(current.fetchedAt) : "no data"}</span>
    </div>
  );
}

export default function App() {
  const { page, itemPage, setPage, theme, toggleTheme } = useSettings();
  // A reload on the Item page with no item (or a stale persisted state) falls back to Crafting
  const showItem = page === "item" && itemPage != null;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  return (
    <div className="min-h-screen">
      <header className="bg-background/80 sticky top-0 z-40 border-b backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
          <div className="flex items-center gap-2 font-semibold">
            <ScrollText className="text-primary size-5" />
            <span>Forever Crafter</span>
          </div>
          <nav className="flex items-center gap-1 overflow-x-auto">
            {NAV.map(({ page: p, label, icon: Icon }) => (
              <Button key={p} variant={page === p ? "secondary" : "ghost"} size="sm" onClick={() => setPage(p)}>
                <Icon />
                <span className="hidden md:inline">{label}</span>
              </Button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <HouseSwitcher />
            <Button variant="ghost" size="icon-sm" onClick={toggleTheme} aria-label="Toggle theme">
              {theme === "dark" ? <Sun /> : <Moon />}
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        {(page === "crafting" || (page === "item" && !showItem)) && <CraftingPage />}
        {showItem && <ItemPage />}
        {page === "prices" && <PricesPage />}
        {page === "market" && <CraftingPage /> /* Task 13 replaces this with the Market page */}
        {page === "shopping" && <ShoppingPage />}
        {page === "character" && <CharacterPage />}
        {page === "settings" && <SettingsPage />}
      </main>
    </div>
  );
}
