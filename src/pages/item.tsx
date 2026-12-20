import { useState } from "react";
import { ArrowLeft, ExternalLink } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from "recharts";
import { formatMoney } from "@shared/money.ts";
import { computeRecipeProfit } from "@shared/profit.ts";
import { HISTORY_RANGES, type HistoryPoint, type HistoryRange, type ItemAnalysis, type Profile, type Recipe } from "@shared/types.ts";
import { localHourLabel, localHourOrder, localWeekdayLabels } from "@shared/windows.ts";
import { BAR_CURSOR, ChartTooltipBox, LINE_CURSOR } from "@/components/chart-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ItemIcon } from "@/components/item-icon";
import { Money } from "@/components/money";
import { SetupGuard } from "@/components/setup-guard";
import { useItemAnalysis, useItemDetails, useItemHistory, useItemRecipeIndex, useItems, usePrices, useRecipeIndex, useVendorPrices } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useSettings } from "@/store/settings";

const QUALITY = ["text-q0", "text-q1", "text-q2", "text-q3", "text-q4", "text-q5"];
const RANGE_LABEL: Record<HistoryRange, string> = { "24h": "24h", "7d": "7d", "30d": "30d", "1y": "1y" };

type HistoryTooltipProps = TooltipContentProps;

function PriceTooltip({ active, payload }: HistoryTooltipProps) {
  const p = payload?.[0]?.payload as (HistoryPoint & { label: string; full: string }) | undefined;
  if (!active || !p) return null;
  const price = (v: number | null) => (v == null ? "—" : formatMoney(v));
  return (
    <ChartTooltipBox
      title={p.full}
      rows={[
        { name: "10th percentile", value: price(p.p10), color: "var(--color-gold)" },
        { name: "Lowest", value: price(p.min), color: "var(--muted-foreground)" },
        { name: "Quantity", value: p.quantity.toLocaleString("en-US"), muted: true },
        ...(p.listings != null ? [{ name: "Listings", value: p.listings.toLocaleString("en-US"), muted: true }] : []),
      ]}
    />
  );
}

function ProfileTooltip({ active, payload }: HistoryTooltipProps) {
  const b = payload?.[0]?.payload as { label: string; pct: number | null; samples: number } | undefined;
  if (!active || !b) return null;
  const pct = b.pct == null ? "No data" : `${b.pct > 0 ? "+" : ""}${Math.round(b.pct)}% vs 30-day average`;
  return <ChartTooltipBox title={b.label} rows={[{ name: "Price", value: pct, color: (b.pct ?? 0) > 0 ? "var(--color-amber-500)" : "var(--color-emerald-500)" }]} footer={`${b.samples} ${b.samples === 1 ? "sample" : "samples"}`} />;
}

function VerdictBadge({ analysis, listed }: { analysis: ItemAnalysis | undefined; listed: boolean }) {
  if (!listed) return <span className="text-muted-foreground">Not listed</span>;
  switch (analysis?.verdict) {
    case "cheap":
      return <Badge variant="success">Cheap</Badge>;
    case "expensive":
      return <Badge variant="warning">Expensive</Badge>;
    case "normal":
      return <Badge variant="secondary">Normal</Badge>;
    default:
      return <span className="text-muted-foreground">Learning</span>;
  }
}

function PriceChart({ points, hourly }: { points: HistoryPoint[]; hourly: boolean }) {
  if (points.length < 2) {
    return <p className="text-muted-foreground py-16 text-center text-sm">Not enough snapshots yet. History builds up with every refresh.</p>;
  }
  const data = points.map((p) => ({
    ...p,
    label: new Date(p.t).toLocaleString(undefined, hourly ? { day: "2-digit", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" }),
    full: new Date(p.t).toLocaleString(undefined, hourly ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }),
  }));
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} minTickGap={28} />
          <YAxis yAxisId="price" tickFormatter={(v: number) => formatMoney(v)} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} width={84} />
          <YAxis yAxisId="qty" orientation="right" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} width={48} />
          <ChartTooltip content={PriceTooltip} cursor={LINE_CURSOR} />
          <Bar yAxisId="qty" dataKey="quantity" name="Quantity" fill="var(--muted-foreground)" fillOpacity={0.25} isAnimationActive={false} />
          <Line yAxisId="price" type="monotone" dataKey="p10" name="10th percentile" stroke="var(--color-gold)" strokeWidth={2} dot={false} connectNulls={false} />
          <Line yAxisId="price" type="monotone" dataKey="min" name="Lowest" stroke="var(--muted-foreground)" strokeWidth={1.5} dot={false} strokeDasharray="4 3" connectNulls={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function ProfilePanel({ title, profile, labels, order, hint }: { title: string; profile: Profile | undefined; labels: string[]; order?: number[]; hint: string }) {
  // Buckets are UTC; `order` lists the indexes in the viewer's local order (hour profiles start at local midnight)
  const buckets = profile ? (order ?? profile.buckets.map((b) => b.index)).map((i) => profile.buckets[i]) : [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {!profile ? (
          <Skeleton className="h-40" />
        ) : !profile.ready ? (
          <p className="text-muted-foreground py-12 text-center text-sm">
            Learning: {profile.days} of {profile.needDays} days
          </p>
        ) : (
          <>
            <div className="h-40 w-full">
              <ResponsiveContainer>
                <BarChart data={buckets.map((b) => ({ ...b, label: labels[b.index] }))} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} interval={labels.length > 7 ? 2 : 0} />
                  <YAxis tickFormatter={(v: number) => `${v > 0 ? "+" : ""}${Math.round(v)}%`} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} width={44} />
                  <ChartTooltip content={ProfileTooltip} cursor={BAR_CURSOR} />
                  <Bar dataKey="pct" name="Price" isAnimationActive={false}>
                    {buckets.map((b) => (
                      <Cell key={b.index} fill={(b.pct ?? 0) > 0 ? "var(--color-amber-500)" : "var(--color-emerald-500)"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-muted-foreground mt-2 text-xs">{hint}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RecipeList({ title, recipes }: { title: string; recipes: Recipe[] }) {
  const { map: items } = useItems();
  const prices = usePrices();
  const vendor = useVendorPrices();
  const { professions } = useRecipeIndex();
  const { basis, ahCutPct, setPage, setCrafting } = useSettings();
  if (!recipes.length) return null;
  const opts = { basis, ahCutPct, vendorPrices: vendor.prices };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        {recipes.map((r) => {
          const p = computeRecipeProfit(r, prices.data?.items ?? {}, opts, items);
          return (
            <button
              key={r.spellId}
              className="hover:bg-muted/60 focus-visible:ring-ring/50 flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-none"
              onClick={() => {
                setCrafting({ search: r.name, profession: "all" });
                setPage("crafting");
              }}
            >
              <span>
                <span className="font-medium">{r.name}</span>
                <span className="text-muted-foreground ml-2 text-xs">{professions.get(r.professionId)?.name}</span>
              </span>
              <Money value={p.profit} colorize />
            </button>
          );
        })}
      </CardContent>
    </Card>
  );
}

function ItemView({ id }: { id: number }) {
  const { map: items } = useItems();
  const item = items.get(id);
  const details = useItemDetails(id);
  const prices = usePrices();
  const analysis = useItemAnalysis(id);
  const [range, setRange] = useState<HistoryRange>("7d");
  const history = useItemHistory(id, range);
  const { byProduct, byReagent } = useItemRecipeIndex();
  const goBack = useSettings((s) => s.goBack);

  const d = details.data;
  const name = d?.name ?? item?.name ?? `Item #${id}`;
  const quality = d?.quality ?? item?.quality ?? -1;
  const qualityClass = quality >= 0 ? (QUALITY[quality] ?? "text-q1") : "text-muted-foreground";
  const subtitle = [d?.className, d?.subclassName, d?.inventoryType].filter(Boolean).join(" · ");
  const entry = prices.data?.items[id];
  const a = analysis.data;

  const tiles: [string, React.ReactNode][] = [
    ["Lowest", <Money value={entry?.min} />],
    ["10th pct", <Money value={entry?.p10} />],
    ["Median", <Money value={entry?.median} />],
    ["Typical (30d)", <Money value={a?.typical} />],
    ["Verdict", <VerdictBadge analysis={a} listed={!!entry} />],
    ["Listings · units", entry ? `${entry.listings} · ${entry.quantity.toLocaleString("en-US")}` : "—"],
    [
      "Gone per day",
      a?.turnover != null ? (
        <span title="Upper bound: expired and cancelled auctions count too" className="tabular-nums">
          ~{Math.round(a.turnover).toLocaleString("en-US")}
        </span>
      ) : (
        "—"
      ),
    ],
  ];

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={goBack}>
        <ArrowLeft /> Back
      </Button>
      <div className="flex items-start gap-4">
        <ItemIcon icon={item?.icon} size={56} className="rounded-md" />
        <div className="min-w-0">
          <h1 className={cn("text-2xl font-semibold tracking-tight", qualityClass)}>{name}</h1>
          <p className="text-muted-foreground text-sm">
            {subtitle || `Item #${id}`}
            {" · "}
            <a href={`https://www.wowhead.com/forever/item=${id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
              Wowhead <ExternalLink className="size-3" />
            </a>
          </p>
          {prices.data && <p className="text-muted-foreground text-xs">{prices.data.houseName}</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map(([label, value], i) => (
          <div key={i} className="bg-muted/40 rounded-md p-2">
            <div className="text-muted-foreground text-xs">{label}</div>
            <div className="font-medium">{value}</div>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">Price history</CardTitle>
          <Tabs value={range} onValueChange={(v) => setRange(v as HistoryRange)}>
            <TabsList>
              {HISTORY_RANGES.map((r) => (
                <TabsTrigger key={r} value={r}>
                  {RANGE_LABEL[r]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent>{history.isLoading ? <Skeleton className="h-72" /> : <PriceChart points={history.data?.points ?? []} hourly={range === "24h" || range === "7d"} />}</CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <ProfilePanel title="By weekday" profile={a?.weekday} labels={localWeekdayLabels()} hint="10th percentile price vs the 30-day average, by local weekday." />
        <ProfilePanel
          title="By hour"
          profile={a?.hour}
          labels={Array.from({ length: 24 }, (_, h) => localHourLabel(h))}
          order={localHourOrder()}
          hint="10th percentile price vs the 7-day average, by local hour of day."
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <RecipeList title="Crafted by" recipes={byProduct.get(id) ?? []} />
        <RecipeList title="Used in" recipes={byReagent.get(id) ?? []} />
      </div>
    </div>
  );
}

export function ItemPage() {
  const itemPage = useSettings((s) => s.itemPage);
  if (itemPage == null) return null;
  return (
    <SetupGuard>
      <ItemView id={itemPage} />
    </SetupGuard>
  );
}
