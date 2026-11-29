import { useMemo } from "react";
import { ShoppingCart, Trash2 } from "lucide-react";
import { aggregateReagents, computeRecipeProfit } from "@shared/profit.ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/empty-state";
import { ItemName } from "@/components/item-name";
import { Money } from "@/components/money";
import { SetupGuard } from "@/components/setup-guard";
import { useItems, usePrices, useRecipeIndex, useVendorPrices } from "@/lib/api";
import { useSettings } from "@/store/settings";

function ShoppingList() {
  const { shopping, setShoppingTimes, removeFromShopping, clearShopping, basis, ahCutPct, setPage } = useSettings();
  const { bySpell } = useRecipeIndex();
  const { map: items } = useItems();
  const prices = usePrices();
  const vendor = useVendorPrices();

  const { crafts, reagents, totals } = useMemo(() => {
    const priceMap = prices.data?.items ?? {};
    const opts = { basis, ahCutPct, vendorPrices: vendor.prices };
    const crafts = shopping
      .map((e) => ({ entry: e, recipe: bySpell.get(e.spellId) }))
      .filter((c): c is { entry: (typeof shopping)[number]; recipe: NonNullable<typeof c.recipe> } => !!c.recipe)
      .map(({ entry, recipe }) => ({ entry, recipe, profit: computeRecipeProfit(recipe, priceMap, opts, items) }));
    const reagents = aggregateReagents(
      crafts.map((c) => ({ recipe: c.recipe, times: c.entry.times })),
      priceMap,
      opts,
    );
    const cost = reagents.reduce((s, r) => s + (r.total ?? 0), 0);
    const missing = reagents.filter((r) => r.total == null).length;
    const revenue = crafts.reduce((s, c) => s + (c.profit.revenue ?? 0) * c.entry.times, 0);
    return { crafts, reagents, totals: { cost, missing, revenue, profit: revenue - cost } };
  }, [shopping, bySpell, items, prices.data, vendor.prices, basis, ahCutPct]);

  if (!crafts.length) {
    return (
      <EmptyState
        icon={<ShoppingCart className="size-5" />}
        title="Your shopping list is empty"
        action={
          <Button size="sm" onClick={() => setPage("crafting")}>
            Go to crafting
          </Button>
        }
      >
        Add recipes with the + button on the Crafting page. The list adds up every reagent you need to buy.
      </EmptyState>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Crafts</CardTitle>
          <Button variant="ghost" size="sm" onClick={clearShopping}>
            <Trash2 /> Clear
          </Button>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Recipe</TableHead>
                <TableHead className="w-24">Times</TableHead>
                <TableHead className="text-right">Profit</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {crafts.map(({ entry, recipe, profit }) => (
                <TableRow key={recipe.spellId}>
                  <TableCell className="pl-6">
                    <div className="font-medium">{recipe.name}</div>
                    {recipe.productId && (
                      <div className="text-xs">
                        {recipe.productCount * entry.times}× <ItemName id={recipe.productId} item={items.get(recipe.productId)} />
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={1}
                      className="h-8 w-20"
                      value={entry.times}
                      onChange={(e) => setShoppingTimes(recipe.spellId, Number(e.target.value))}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={profit.profit != null ? profit.profit * entry.times : null} colorize />
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => removeFromShopping(recipe.spellId)}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reagents to buy</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Reagent</TableHead>
                <TableHead className="text-right">Need</TableHead>
                <TableHead className="text-right">Unit</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="pr-6">From</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reagents.map((r) => (
                <TableRow key={r.itemId}>
                  <TableCell className="pl-6">
                    <ItemName id={r.itemId} item={items.get(r.itemId)} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.count.toLocaleString("en-US")}</TableCell>
                  <TableCell className="text-right">
                    <Money value={r.unit} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={r.total} />
                  </TableCell>
                  <TableCell className="pr-6">
                    {r.source === "ah" && <Badge variant="secondary">AH</Badge>}
                    {r.source === "vendor" && <Badge variant="success">Vendor</Badge>}
                    {r.source === "missing" && <Badge variant="warning">No price</Badge>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="pl-6" colSpan={3}>
                  Total cost{totals.missing ? ` (${totals.missing} unpriced)` : ""}
                </TableCell>
                <TableCell className="text-right">
                  <Money value={totals.cost} />
                </TableCell>
                <TableCell />
              </TableRow>
              <TableRow>
                <TableCell className="pl-6" colSpan={3}>
                  Expected revenue after AH cut
                </TableCell>
                <TableCell className="text-right">
                  <Money value={totals.revenue} />
                </TableCell>
                <TableCell />
              </TableRow>
              <TableRow>
                <TableCell className="pl-6" colSpan={3}>
                  Expected profit
                </TableCell>
                <TableCell className="text-right">
                  <Money value={totals.profit} colorize />
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export function ShoppingPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Shopping list</h1>
        <p className="text-muted-foreground text-sm">Everything to buy before a crafting session, priced at the current auction house.</p>
      </div>
      <SetupGuard>
        <ShoppingList />
      </SetupGuard>
    </div>
  );
}
