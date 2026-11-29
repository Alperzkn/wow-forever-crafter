import { useMemo, useState } from "react";
import { Search, TrendingDown, TrendingUp } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@shared/money.ts";
import type { HistoryPoint, PriceEntry } from "@shared/types.ts";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ItemName } from "@/components/item-name";
import { Money } from "@/components/money";
import { SetupGuard } from "@/components/setup-guard";
import { useHistory, useItems, usePrices, useRecipeIndex } from "@/lib/api";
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

function HistoryChart({ points, hourly }: { points: HistoryPoint[]; hourly: boolean }) {
  if (points.length < 2) {
    return <p className="text-muted-foreground py-12 text-center text-sm">Not enough snapshots yet. History builds up with every refresh.</p>;
  }
  const data = points.map((p) => ({ ...p, label: new Date(p.t).toLocaleString(undefined, hourly ? { day: "2-digit", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }) }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} minTickGap={24} />
          <YAxis tickFormatter={(v: number) => formatMoney(v)} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} width={84} />
          <ChartTooltip
            contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
            formatter={(v, name) => [name === "Quantity" ? Number(v).toLocaleString("en-US") : formatMoney(Number(v)), name]}
          />
          <Line type="monotone" dataKey="p10" name="10th percentile" stroke="var(--color-gold)" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="min" name="Lowest" stroke="var(--muted-foreground)" strokeWidth={1.5} dot={false} strokeDasharray="4 3" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ItemHistoryDialog({ itemId, onClose }: { itemId: number | null; onClose: () => void }) {
  const { map: items } = useItems();
  const prices = usePrices();
  const history = useHistory(itemId);
  const entry: PriceEntry | undefined = itemId != null ? prices.data?.items[itemId] : undefined;
  const item = itemId != null ? items.get(itemId) : undefined;
  return (
    <Dialog open={itemId != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{itemId != null && <ItemName id={itemId} item={item} />}</DialogTitle>
          <DialogDescription>Price history on {prices.data?.houseName}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          {[
            ["Lowest", <Money value={entry?.min} />],
            ["10th pct", <Money value={entry?.p10} />],
            ["Market", <Money value={entry?.market} />],
            ["Vendor sells for", <Money value={item?.sellPrice || null} />],
            ["On AH", entry ? `${entry.quantity.toLocaleString("en-US")} (${entry.listings})` : "—"],
          ].map(([label, value], i) => (
            <div key={i} className="bg-muted/40 rounded-md p-2">
              <div className="text-muted-foreground text-xs">{label}</div>
              <div className="font-medium">{value}</div>
            </div>
          ))}
        </div>
        {history.isLoading ? (
          <Skeleton className="h-64" />
        ) : (
          <Tabs defaultValue="hourly">
            <TabsList>
              <TabsTrigger value="hourly">Last 72 h</TabsTrigger>
              <TabsTrigger value="daily">Daily</TabsTrigger>
            </TabsList>
            <TabsContent value="hourly">
              <HistoryChart points={history.data?.hourly ?? []} hourly />
            </TabsContent>
            <TabsContent value="daily">
              <HistoryChart points={history.data?.daily ?? []} hourly={false} />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PricesTable() {
  const prices = usePrices();
  const { map: items } = useItems();
  const { reagentIds } = useRecipeIndex();
  const { pricesSearch, setPricesSearch, pricesReagentsOnly, setPricesReagentsOnly } = useSettings();
  const [selected, setSelected] = useState<number | null>(null);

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
                <TableRow key={id} className="cursor-pointer" onClick={() => setSelected(id)}>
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
      <ItemHistoryDialog itemId={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

export function PricesPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Auction house prices</h1>
        <p className="text-muted-foreground text-sm">Current buyouts per unit. Click an item for its price history.</p>
      </div>
      <SetupGuard>
        <PricesTable />
      </SetupGuard>
    </div>
  );
}
