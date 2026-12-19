import { Fragment, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Search } from "lucide-react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { computeRecipeProfit, type PriceBasis, type RecipeProfit } from "@shared/profit.ts";
import { parseMoney } from "@shared/money.ts";
import type { RecipeSummary } from "@shared/types.ts";
import { formatWindow } from "@shared/windows.ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ItemName } from "@/components/item-name";
import { Money } from "@/components/money";
import { SetupGuard } from "@/components/setup-guard";
import { useItems, useKnownRecipes, useMarket, usePrices, useRecipeIndex, useRecipeTiming, useRecipes, useVendorPrices } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSettings, type SortKey } from "@/store/settings";

const PAGE = 150;

export const BASIS_LABEL: Record<PriceBasis, string> = {
  min: "Lowest buyout",
  p10: "10th percentile",
  market: "Market value (14d)",
};

export function BasisSelect() {
  const basis = useSettings((s) => s.basis);
  const setBasis = useSettings((s) => s.setBasis);
  return (
    <Select value={basis} onValueChange={(v) => setBasis(v as PriceBasis)}>
      <SelectTrigger size="sm" className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(BASIS_LABEL) as PriceBasis[]).map((b) => (
          <SelectItem key={b} value={b}>
            {BASIS_LABEL[b]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SortHead({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) {
  const sort = useSettings((s) => s.crafting.sort);
  const setSort = useSettings((s) => s.setSort);
  const active = sort.key === k;
  return (
    <TableHead className={className}>
      <button className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground")} onClick={() => setSort(k)}>
        {children}
        {active && (sort.dir === "desc" ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
      </button>
    </TableHead>
  );
}

/** Profit now − typical, in copper; -Infinity while learning so such rows sort last. */
function vsTypical(summary: RecipeSummary | undefined): number {
  return summary?.profitNow != null && summary.profitTypical != null ? summary.profitNow - summary.profitTypical : -Infinity;
}

/** Percentage difference of now vs typical, with sign; null when typical is unknown or 0. */
function pctDiff(now: number | null | undefined, typical: number | null | undefined): number | null {
  return now != null && typical ? ((now - typical) / Math.abs(typical)) * 100 : null;
}

function Pct({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  const tone = value >= 20 ? "text-emerald-500" : value <= -20 ? "text-red-500" : "text-muted-foreground";
  return (
    <span className={cn("tabular-nums", tone)}>
      {value > 0 ? "+" : ""}
      {Math.round(value)}%
    </span>
  );
}

function sortValue(p: RecipeProfit, key: SortKey, summary: RecipeSummary | undefined): number | string {
  switch (key) {
    case "profit":
      return p.profit ?? -Infinity;
    case "typical":
      return vsTypical(summary);
    case "margin":
      return p.margin ?? -Infinity;
    case "cost":
      return p.cost ?? Infinity;
    case "sell":
      return p.sellUnit ?? -Infinity;
    case "listings":
      return p.productListings;
    case "skill":
      return p.recipe.skill ?? 0;
    case "name":
      return p.recipe.name.toLowerCase();
  }
}

function Timing({ spellId }: { spellId: number }) {
  const timing = useRecipeTiming(spellId);
  if (timing.isLoading) return <Skeleton className="h-20" />;
  const t = timing.data;
  if (!t) return <p className="text-muted-foreground text-sm">Timing unavailable</p>;
  const line = (label: string, now: number | null, typical: number | null) => (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">
        <Money value={now} />
      </dd>
      <dd className="text-muted-foreground text-right">
        → <Money value={typical} />
      </dd>
      <dd className="text-right">
        <Pct value={pctDiff(now, typical)} />
      </dd>
    </div>
  );
  const learning = (w: typeof t.buy) => (!w.weekdayReady || !w.hourReady ? <span className="text-muted-foreground"> (learning)</span> : null);
  const series = t.series.map((p) => ({ t: p.t, profit: p.profit }));
  return (
    <div className="grid gap-4 md:grid-cols-[1fr_auto]">
      <div className="space-y-2 text-sm">
        <div className="text-muted-foreground text-xs font-medium">Now → typical (30 days)</div>
        <dl className="grid grid-cols-[auto_auto_auto_auto] gap-x-4 gap-y-1">
          {line("Materials", t.costNow, t.costTypical)}
          {line("Product", t.productNow, t.productTypical)}
          {line("Profit", t.profitNow, t.profitTypical)}
        </dl>
        <div>
          Best time to buy: <span className="font-medium">{formatWindow(t.buy)}</span>
          {learning(t.buy)}
        </div>
        <div>
          Best time to sell: <span className="font-medium">{formatWindow(t.sell)}</span>
          {learning(t.sell)}
        </div>
      </div>
      <div className="self-end">
        <div className="text-muted-foreground mb-1 text-xs">Profit, last 30 days</div>
        <div className="h-8 w-40">
          <ResponsiveContainer>
            <LineChart data={series} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
              <Line type="monotone" dataKey="profit" stroke="var(--color-gold)" strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function Breakdown({ p }: { p: RecipeProfit }) {
  const { map: items } = useItems();
  return (
    <div className="bg-muted/40 space-y-4 rounded-md p-3">
      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
      <table className="self-start text-sm">
        <thead className="text-muted-foreground text-xs">
          <tr>
            <th className="pr-4 text-left font-medium">Reagent</th>
            <th className="pr-4 text-right font-medium">Qty</th>
            <th className="pr-4 text-right font-medium">Unit</th>
            <th className="pr-4 text-right font-medium">Total</th>
            <th className="text-left font-medium">Source</th>
          </tr>
        </thead>
        <tbody>
          {p.reagents.map((r) => (
            <tr key={r.itemId}>
              <td className="py-0.5 pr-4">
                <ItemName id={r.itemId} item={items.get(r.itemId)} />
              </td>
              <td className="pr-4 text-right tabular-nums">{r.count}</td>
              <td className="pr-4 text-right">
                <Money value={r.unit} />
              </td>
              <td className="pr-4 text-right">
                <Money value={r.total} />
              </td>
              <td>
                {r.source === "ah" && <Badge variant="secondary">AH</Badge>}
                {r.source === "vendor" && <Badge variant="success">Vendor</Badge>}
                {r.source === "missing" && <Badge variant="warning">No price</Badge>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 self-start text-sm">
        <dt className="text-muted-foreground">Makes</dt>
        <dd className="text-right tabular-nums">{p.recipe.productCount}×</dd>
        <dt className="text-muted-foreground">Reagent cost</dt>
        <dd className="text-right">
          <Money value={p.cost ?? p.partialCost} />
          {p.cost == null && <span className="text-muted-foreground"> +?</span>}
        </dd>
        <dt className="text-muted-foreground">Revenue after AH cut</dt>
        <dd className="text-right">
          <Money value={p.revenue} />
        </dd>
        <dt className="text-muted-foreground">Vendor sell value</dt>
        <dd className="text-right">
          <Money value={p.vendorSell} />
        </dd>
        <dt className="text-muted-foreground">Product on AH</dt>
        <dd className="text-right tabular-nums">
          {p.productQuantity} in {p.productListings} listings
        </dd>
      </dl>
      </div>
      <Timing spellId={p.recipe.spellId} />
    </div>
  );
}

function CraftingTable() {
  const recipes = useRecipes();
  const { map: items } = useItems();
  const prices = usePrices();
  const vendor = useVendorPrices();
  const { professions } = useRecipeIndex();
  const known = useKnownRecipes();
  const market = useMarket();
  const byRecipe = market.data?.byRecipe;
  const { basis, ahCutPct, crafting, setCrafting, addToShopping } = useSettings();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [minProfitText, setMinProfitText] = useState(crafting.minProfit ? `${crafting.minProfit / 10000}g` : "");

  const rows = useMemo(() => {
    const priceMap = prices.data?.items ?? {};
    const opts = { basis, ahCutPct, vendorPrices: vendor.prices };
    const q = crafting.search.trim().toLowerCase();
    const out: RecipeProfit[] = [];
    for (const r of recipes.data?.recipes ?? []) {
      if (crafting.profession !== "all" && r.professionId !== crafting.profession) continue;
      if (crafting.onlyKnown && known.hasCharacter && !known.isKnown(r)) continue;
      if (q) {
        const product = r.productId ? items.get(r.productId)?.name.toLowerCase() : "";
        const reagentHit = r.reagents.some((g) => items.get(g.itemId)?.name.toLowerCase().includes(q));
        if (!r.name.toLowerCase().includes(q) && !product?.includes(q) && !reagentHit) continue;
      }
      const p = computeRecipeProfit(r, priceMap, opts, items);
      if (crafting.hideIncomplete && p.profit == null) continue;
      if (crafting.minProfit && (p.profit ?? -Infinity) < crafting.minProfit) continue;
      out.push(p);
    }
    const { key, dir } = crafting.sort;
    const mul = dir === "asc" ? 1 : -1;
    out.sort((a, b) => {
      const va = sortValue(a, key, byRecipe?.[a.recipe.spellId]);
      const vb = sortValue(b, key, byRecipe?.[b.recipe.spellId]);
      if (va === vb) return 0;
      return (va < vb ? -1 : 1) * mul;
    });
    return out;
  }, [recipes.data, items, prices.data, vendor.prices, basis, ahCutPct, crafting, known, byRecipe]);

  const profitable = rows.filter((r) => (r.profit ?? 0) > 0).length;
  const professionList = recipes.data?.professions ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-64">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="h-8 pl-8"
            placeholder="Recipe, product or reagent…"
            value={crafting.search}
            onChange={(e) => {
              setCrafting({ search: e.target.value });
              setLimit(PAGE);
            }}
          />
        </div>
        <Select
          value={String(crafting.profession)}
          onValueChange={(v) => {
            setCrafting({ profession: v === "all" ? "all" : Number(v) });
            setLimit(PAGE);
          }}
        >
          <SelectTrigger size="sm" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All professions</SelectItem>
            <SelectSeparator />
            {professionList.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {p.name} <span className="text-muted-foreground">({p.recipeCount})</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <BasisSelect />
        <div className="flex items-center gap-2">
          <Label htmlFor="minprofit" className="text-muted-foreground text-xs">
            Min profit
          </Label>
          <Input
            id="minprofit"
            className="h-8 w-24"
            placeholder="e.g. 50s"
            value={minProfitText}
            onChange={(e) => setMinProfitText(e.target.value)}
            onBlur={() => setCrafting({ minProfit: parseMoney(minProfitText) ?? 0 })}
            onKeyDown={(e) => e.key === "Enter" && setCrafting({ minProfit: parseMoney(minProfitText) ?? 0 })}
          />
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="flex items-center gap-2">
              <Switch
                id="known"
                checked={crafting.onlyKnown}
                disabled={!known.hasCharacter}
                onCheckedChange={(v) => setCrafting({ onlyKnown: v })}
              />
              <Label htmlFor="known" className="text-sm">
                Only my recipes
              </Label>
            </div>
          </TooltipTrigger>
          <TooltipContent>{known.hasCharacter ? `${known.count} known recipes loaded` : "Load your character on the Character page first"}</TooltipContent>
        </Tooltip>
        <div className="flex items-center gap-2">
          <Switch id="incomplete" checked={crafting.hideIncomplete} onCheckedChange={(v) => setCrafting({ hideIncomplete: v })} />
          <Label htmlFor="incomplete" className="text-sm">
            Hide unpriced
          </Label>
        </div>
      </div>

      <p className="text-muted-foreground text-sm">
        {rows.length.toLocaleString("en-US")} recipes · <span className="text-emerald-500">{profitable} profitable</span> · prices by{" "}
        {BASIS_LABEL[basis].toLowerCase()}, {ahCutPct}% AH cut
      </p>

      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <SortHead k="name">Recipe</SortHead>
                <SortHead k="skill" className="text-right">
                  Skill
                </SortHead>
                <TableHead>Makes</TableHead>
                <SortHead k="cost" className="text-right">
                  Cost
                </SortHead>
                <SortHead k="sell" className="text-right">
                  Sells for
                </SortHead>
                <SortHead k="profit" className="text-right">
                  Profit
                </SortHead>
                <SortHead k="typical" className="text-right">
                  vs typical
                </SortHead>
                <SortHead k="margin" className="text-right">
                  Margin
                </SortHead>
                <SortHead k="listings" className="text-right">
                  Listings
                </SortHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, limit).map((p) => {
                const open = expanded === p.recipe.spellId;
                const prof = professions.get(p.recipe.professionId);
                const summary = byRecipe?.[p.recipe.spellId];
                return (
                  <Fragment key={`${p.recipe.professionId}-${p.recipe.spellId}`}>
                    <TableRow className="cursor-pointer" onClick={() => setExpanded(open ? null : p.recipe.spellId)}>
                      <TableCell className="text-muted-foreground">{open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{p.recipe.name}</span>
                          {known.hasCharacter && known.isKnown(p.recipe) && <Badge variant="success">Known</Badge>}
                          {summary?.matsCheap && <Badge variant="success">Mats cheap</Badge>}
                          {summary?.productHigh && <Badge variant="warning">Product high</Badge>}
                        </div>
                        <div className="text-muted-foreground text-xs">{prof?.name}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p.recipe.skill ?? "—"}</TableCell>
                      <TableCell>
                        {p.recipe.productId ? (
                          <span>
                            {p.recipe.productCount > 1 && <span className="text-muted-foreground mr-1 tabular-nums">{p.recipe.productCount}×</span>}
                            <ItemName id={p.recipe.productId} item={items.get(p.recipe.productId)} />
                          </span>
                        ) : (
                          <Badge variant="outline">{p.recipe.kind === "enchant" ? "Enchant" : "No item"}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {p.cost != null ? (
                          <Money value={p.cost} />
                        ) : (
                          <span className="text-amber-500" title={`${p.missingReagents} reagent(s) have no price`}>
                            <Money value={p.partialCost} />+?
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Money value={p.sellUnit} />
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        <Money value={p.profit} colorize />
                      </TableCell>
                      <TableCell className="text-right">
                        <Pct value={pctDiff(summary?.profitNow, summary?.profitTypical)} />
                      </TableCell>
                      <TableCell className={cn("text-right tabular-nums", (p.margin ?? 0) > 0 ? "text-emerald-500" : (p.margin ?? 0) < 0 ? "text-red-500" : "")}>
                        {p.margin != null ? `${Math.round(p.margin * 100)}%` : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p.productListings || "—"}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Add to shopping list"
                          onClick={(e) => {
                            e.stopPropagation();
                            addToShopping(p.recipe.spellId);
                          }}
                        >
                          <Plus />
                        </Button>
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={11}>
                          <Breakdown p={p} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={11} className="text-muted-foreground py-10 text-center">
                    No recipes match. Try turning off “Hide unpriced” or clearing the filters.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {rows.length > limit && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
            Show more ({(rows.length - limit).toLocaleString("en-US")} left)
          </Button>
        </div>
      )}
    </div>
  );
}

export function CraftingPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Crafting profits</h1>
        <p className="text-muted-foreground text-sm">What each recipe costs to make from AH and vendor reagents, and what it sells for. Click a row for the breakdown.</p>
      </div>
      <SetupGuard>
        <CraftingTable />
      </SetupGuard>
    </div>
  );
}
