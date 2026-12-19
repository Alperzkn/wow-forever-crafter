import { useMemo } from "react";
import { Search, TrendingDown, TrendingUp } from "lucide-react";
import type { PriceEntry } from "@shared/types.ts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ItemName } from "@/components/item-name";
import { Money } from "@/components/money";
import { SetupGuard } from "@/components/setup-guard";
import { useItems, usePrices, useRecipeIndex } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSettings } from "@/store/settings";

const LIMIT = 300;

export function Trend({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  const up = value > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", Math.abs(value) < 1 ? "text-muted-foreground" : up ? "text-emerald-500" : "text-red-500")}>
      <Icon className="size-3" />
      {value > 0 ? "+" : ""}
      {value.toFixed(0)}%
    </span>
  );
}

function PricesTable() {
  const prices = usePrices();
  const { map: items } = useItems();
  const { reagentIds } = useRecipeIndex();
  const { pricesSearch, setPricesSearch, pricesReagentsOnly, setPricesReagentsOnly, openItem } = useSettings();

  const rows = useMemo(() => {
    const q = pricesSearch.trim().toLowerCase();
    const out: { id: number; e: PriceEntry; name: string }[] = [];
    for (const [idStr, e] of Object.entries(prices.data?.items ?? {})) {
      const id = Number(idStr);
      if (pricesReagentsOnly && !reagentIds.has(id)) continue;
      const name = items.get(id)?.name ?? `Item #${id}`;
      if (q && !name.toLowerCase().includes(q) && idStr !== q) continue;
      out.push({ id, e, name });
    }
    return out.sort((a, b) => b.e.quantity - a.e.quantity);
  }, [prices.data, items, reagentIds, pricesSearch, pricesReagentsOnly]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input className="h-8 pl-8" placeholder="Item name or id…" value={pricesSearch} onChange={(e) => setPricesSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <Switch id="reagents" checked={pricesReagentsOnly} onCheckedChange={setPricesReagentsOnly} />
          <Label htmlFor="reagents">Crafting items only</Label>
        </div>
        <span className="text-muted-foreground text-sm">
          {rows.length.toLocaleString("en-US")} items{rows.length > LIMIT ? ` (showing ${LIMIT}, refine the search)` : ""}
        </span>
      </div>
      <Card className="py-0">
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Lowest</TableHead>
                <TableHead className="text-right">10th pct</TableHead>
                <TableHead className="text-right">Median</TableHead>
                <TableHead className="text-right">Market</TableHead>
                <TableHead className="text-right">24h</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Listings</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, LIMIT).map(({ id, e }) => (
                <TableRow key={id} className="cursor-pointer" onClick={() => openItem(id)}>
                  <TableCell>
                    <ItemName id={id} item={items.get(id)} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={e.min} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={e.p10} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={e.median} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={e.market} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Trend value={e.trend} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{e.quantity.toLocaleString("en-US")}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.listings}</TableCell>
                </TableRow>
              ))}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={8} className="text-muted-foreground py-10 text-center">
                    {prices.data?.fetchedAt ? "No items match." : "No snapshot for this auction house yet. Use the refresh button at the top."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export function PricesPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Auction house prices</h1>
        <p className="text-muted-foreground text-sm">Current buyouts per unit. Click an item for its history and analysis.</p>
      </div>
      <SetupGuard>
        <PricesTable />
      </SetupGuard>
    </div>
  );
}
