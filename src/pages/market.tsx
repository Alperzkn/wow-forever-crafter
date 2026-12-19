import { useMemo, useState, type ReactNode } from "react";
import type { MarketItemRow, MarketRecipeRow, TimingRow } from "@shared/types.ts";
import { formatWindow } from "@shared/windows.ts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ItemName } from "@/components/item-name";
import { Money } from "@/components/money";
import { SetupGuard } from "@/components/setup-guard";
import { useItems, useKnownRecipes, useMarket, usePrices, useRecipeIndex, useRecipes } from "@/lib/api";
import { timeAgo } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useSettings } from "@/store/settings";

const PAGE = 100;

function Pct({ value, tone }: { value: number | null; tone: "good" | "warn" }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("tabular-nums", tone === "good" ? "text-emerald-500" : "text-amber-500")}>
      {value > 0 ? "+" : ""}
      {Math.round(value)}%
    </span>
  );
}

function Panel({ title, description, empty, children }: { title: string; description: string; empty: boolean; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">{empty ? <p className="text-muted-foreground py-6 text-center">{children}</p> : children}</CardContent>
    </Card>
  );
}

function RecipeRows({ rows }: { rows: MarketRecipeRow[] }) {
  const { professions } = useRecipeIndex();
  const { setPage, setCrafting } = useSettings();
  return (
    <>
      {rows.map((r) => (
        <button
          key={r.spellId}
          className="hover:bg-muted/60 focus-visible:ring-ring/50 grid w-full grid-cols-[1fr_auto] items-center gap-x-3 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:outline-none"
          onClick={() => {
            setCrafting({ search: r.name, profession: "all" });
            setPage("crafting");
          }}
        >
          <span className="min-w-0">
            <span className="block truncate font-medium">{r.name}</span>
            <span className="text-muted-foreground block text-xs">{professions.get(r.professionId)?.name}</span>
          </span>
          <span className="text-right">
            <Money value={r.profitNow} colorize />
            <span className="text-muted-foreground block text-xs">
              typical <Money value={r.profitTypical} /> · <Pct value={r.pct} tone="good" />
            </span>
          </span>
        </button>
      ))}
    </>
  );
}

function ItemRows({ rows, tone, verb }: { rows: MarketItemRow[]; tone: "good" | "warn"; verb: string }) {
  const { map: items } = useItems();
  const { bySpell } = useRecipeIndex();
  return (
    <>
      {rows.map((r) => (
        <div key={r.itemId} className="grid grid-cols-[1fr_auto] items-center gap-x-3 px-2 py-1.5">
          <span className="min-w-0">
            <ItemName id={r.itemId} item={items.get(r.itemId)} />
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-muted-foreground block text-xs">
                  {verb} {r.recipes.length} recipe{r.recipes.length === 1 ? "" : "s"}
                </span>
              </TooltipTrigger>
              <TooltipContent>{r.recipes.map((s) => bySpell.get(s)?.name ?? `Spell ${s}`).join(", ")}</TooltipContent>
            </Tooltip>
          </span>
          <span className="text-right">
            <Money value={r.now} />
            <span className="text-muted-foreground block text-xs">
              typical <Money value={r.typical} /> · <Pct value={r.pct} tone={tone} />
            </span>
          </span>
        </div>
      ))}
    </>
  );
}

function MarketView() {
  const market = useMarket();
  const prices = usePrices();
  const recipes = useRecipes();
  const known = useKnownRecipes();
  const { market: filters, setMarket } = useSettings();
  const [limit, setLimit] = useState(PAGE);
  const data = market.data;

  const keep = useMemo(() => {
    const onlyKnown = filters.onlyKnown && known.hasCharacter;
    return (r: { professionId: number; known: boolean }) => (filters.profession === "all" || r.professionId === filters.profession) && (!onlyKnown || r.known);
  }, [filters, known.hasCharacter]);

  const craftNow = (data?.craftNow ?? []).filter(keep);
  const buyNow = (data?.buyNow ?? []).filter((r) => !(filters.onlyKnown && known.hasCharacter) || r.known);
  const sellNow = (data?.sellNow ?? []).filter((r) => !(filters.onlyKnown && known.hasCharacter) || r.known);
  const timing: TimingRow[] = (data?.timing ?? []).filter(keep).sort((a, b) => (b.profitTypical ?? -Infinity) - (a.profitTypical ?? -Infinity));

  if (!prices.data?.fetchedAt) {
    return <p className="text-muted-foreground py-10 text-center">No snapshot for this auction house yet. Use the refresh button at the top.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={String(filters.profession)} onValueChange={(v) => setMarket({ profession: v === "all" ? "all" : Number(v) })}>
          <SelectTrigger size="sm" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All professions</SelectItem>
            <SelectSeparator />
            {(recipes.data?.professions ?? []).map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="flex items-center gap-2">
              <Switch id="market-known" checked={filters.onlyKnown} disabled={!known.hasCharacter} onCheckedChange={(v) => setMarket({ onlyKnown: v })} />
              <Label htmlFor="market-known" className="text-sm">
                Only my recipes
              </Label>
            </div>
          </TooltipTrigger>
          <TooltipContent>{known.hasCharacter ? `${known.count} known recipes loaded` : "Load your character on the Character page first"}</TooltipContent>
        </Tooltip>
        <span className="text-muted-foreground text-sm">{data?.t ? `Compared with snapshot ${timeAgo(data.t)}` : market.isLoading ? "Analysing…" : ""}</span>
      </div>

      {market.isLoading && !data ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="Craft now" description="Recipes whose profit is well above their 30-day typical." empty={!craftNow.length}>
            {craftNow.length ? <RecipeRows rows={craftNow} /> : "Nothing is far above its typical profit right now."}
          </Panel>
          <Panel title="Buy now" description="Materials cheap compared with their typical price." empty={!buyNow.length}>
            {buyNow.length ? <ItemRows rows={buyNow} tone="good" verb="used in" /> : "No crafting material is cheap vs its typical price right now."}
          </Panel>
          <Panel title="Sell now" description="Products dear compared with their typical price." empty={!sellNow.length}>
            {sellNow.length ? <ItemRows rows={sellNow} tone="warn" verb="made by" /> : "No product is expensive vs typical right now."}
          </Panel>
        </div>
      )}

      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Recipe</TableHead>
                <TableHead>Best time to buy</TableHead>
                <TableHead>Best time to sell</TableHead>
                <TableHead className="text-right">Profit typical</TableHead>
                <TableHead className="text-right">Profit now</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {timing.slice(0, limit).map((r) => (
                <TimingTableRow key={r.spellId} row={r} />
              ))}
              {!timing.length && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground py-10 text-center">
                    {data ? "No recipes match the filters." : "Timing appears once the analysis has run."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {timing.length > limit && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
            Show more ({(timing.length - limit).toLocaleString("en-US")} left)
          </Button>
        </div>
      )}
    </div>
  );
}

function TimingTableRow({ row }: { row: TimingRow }) {
  const { professions } = useRecipeIndex();
  return (
    <TableRow>
      <TableCell>
        <div className="font-medium">{row.name}</div>
        <div className="text-muted-foreground text-xs">{professions.get(row.professionId)?.name}</div>
      </TableCell>
      <TableCell>{formatWindow(row.buy)}</TableCell>
      <TableCell>{formatWindow(row.sell)}</TableCell>
      <TableCell className="text-right">
        <Money value={row.profitTypical} />
      </TableCell>
      <TableCell className="text-right">
        <Money value={row.profitNow} colorize />
      </TableCell>
    </TableRow>
  );
}

export function MarketPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Market</h1>
        <p className="text-muted-foreground text-sm">
          What is unusually profitable to craft today, what is cheap to buy, and what sells high, compared with the last 30 days on this house.
        </p>
      </div>
      <SetupGuard>
        <MarketView />
      </SetupGuard>
    </div>
  );
}
