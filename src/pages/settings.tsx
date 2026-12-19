import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, Loader2, Plus, RefreshCw, RotateCcw, Trash2, XCircle } from "lucide-react";
import { houseGroup, isUnusedHouse, rulesetLabel } from "@shared/houses.ts";
import { formatMoney, parseMoney } from "@shared/money.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ItemName } from "@/components/item-name";
import { Money } from "@/components/money";
import { BasisSelect } from "@/pages/crafting";
import { api, useHouses, useItems, useRecipeIndex, useRefresh, useStatus, useVendorPrices } from "@/lib/api";
import { timeAgo, timeUntil } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useSettings } from "@/store/settings";

function Ok({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      {ok ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="text-muted-foreground size-4" />}
      <span className={cn(!ok && "text-muted-foreground")}>{children}</span>
    </div>
  );
}

function StatusCard() {
  const { data: s } = useStatus();
  if (!s) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Status</CardTitle>
        <CardDescription>
          Region <b className="uppercase">{s.region}</b> · ruleset {s.rulesetId} · auto-refresh {s.refreshMinutes > 0 ? `every ${s.refreshMinutes} min` : "off"}
          {s.nextRefreshAt && s.refreshMinutes > 0 && ` (next in ${timeUntil(Date.parse(s.nextRefreshAt))})`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Ok ok={s.configured}>{s.configured ? "Blizzard API credentials set" : "No Blizzard API credentials: fill in .env and restart the server"}</Ok>
        <Ok ok={!!s.recipes}>
          {s.recipes
            ? `${s.recipes.recipeCount.toLocaleString("en-US")} recipes, ${s.recipes.itemCount.toLocaleString("en-US")} items (build ${s.recipes.build}, imported ${timeAgo(s.recipes.generatedAt)})`
            : "No recipe data yet"}
        </Ok>
        <Ok ok={s.tracked.some((t) => t.fetchedAt)}>
          {s.tracked.length ? `${s.tracked.length} auction house(s) tracked` : "No auction house tracked yet"}
        </Ok>
        <Ok ok={s.db.hourlyRows > 0}>
          Price history: {s.db.hourlyRows.toLocaleString("en-US")} hourly and {s.db.dailyRows.toLocaleString("en-US")} daily points (
          {(s.db.bytes / 1_048_576).toFixed(0)} MB). Hourly points are kept {s.db.hourlyDays} days, daily points {s.db.dailyDays} days.
        </Ok>
      </CardContent>
    </Card>
  );
}

function HousesCard() {
  const status = useStatus();
  const houses = useHouses();
  const qc = useQueryClient();
  const refresh = useRefresh();
  const { houseId, setHouse } = useSettings();
  const tracked = new Set(status.data?.tracked.map((t) => t.id) ?? []);

  const setTracked = useMutation({
    mutationFn: api.setTracked,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["status"] }),
  });
  const reload = useMutation({
    mutationFn: () => api.houses(true),
    onSuccess: (data) => qc.setQueryData(["houses"], data),
  });

  const toggle = (id: number, on: boolean) => {
    const next = on ? [...tracked, id] : [...tracked].filter((t) => t !== id);
    setTracked.mutate(next);
    if (on && houseId == null) setHouse(id);
    if (!on && houseId === id) setHouse(next[0] ?? null);
  };

  const statusById = new Map(status.data?.tracked.map((t) => [t.id, t]) ?? []);
  // The unused group (112/115/118) never has auctions; keep it out of the way unless it is already tracked.
  const visibleHouses = (houses.data?.houses ?? []).filter((h) => !isUnusedHouse(h.id) || tracked.has(h.id));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Auction houses</CardTitle>
        <CardDescription>
          Forever has no realms. Each ruleset (Normal, PvP, Roleplay, Roleplay-PvP) has its own Alliance, Horde and neutral Blackwater house, so names
          repeat. Track the house for your faction and ruleset; tracked houses are snapshotted on every auto-refresh. Prices are never shared between
          houses.
        </CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" disabled={!status.data?.configured || reload.isPending} onClick={() => reload.mutate()}>
            <RefreshCw className={cn(reload.isPending && "animate-spin")} /> Reload list
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {houses.isError && (
          <Alert variant="destructive">
            <AlertTitle>Couldn't load auction houses</AlertTitle>
            <AlertDescription>{houses.error.message}</AlertDescription>
          </Alert>
        )}
        {reload.isError && (
          <Alert variant="destructive">
            <AlertTitle>Couldn't load auction houses</AlertTitle>
            <AlertDescription>{reload.error.message}</AlertDescription>
          </Alert>
        )}
        {!houses.data?.houses.length && !houses.isLoading && (
          <p className="text-muted-foreground text-sm">
            {status.data?.configured ? "No houses loaded yet. Click “Reload list”." : "Add your Blizzard credentials to load the auction houses."}
          </p>
        )}
        {!!houses.data?.houses.length && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">Track</TableHead>
                <TableHead>House</TableHead>
                <TableHead>Faction</TableHead>
                <TableHead>Ruleset</TableHead>
                <TableHead>Last snapshot</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleHouses.map((h) => {
                const st = statusById.get(h.id);
                const group = houseGroup(h.id);
                const ruleset = rulesetLabel(h.id);
                return (
                  <TableRow key={h.id} data-state={houseId === h.id ? "selected" : undefined}>
                    <TableCell>
                      <Checkbox checked={tracked.has(h.id)} onCheckedChange={(v) => toggle(h.id, v === true)} aria-label={`Track ${h.name}`} />
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{h.name}</span> <span className="text-muted-foreground text-xs">#{h.id}</span>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn(
                          h.faction === "Alliance" && "border-blue-500/40 bg-blue-500/15 text-blue-500",
                          h.faction === "Horde" && "border-red-500/40 bg-red-500/15 text-red-500",
                          h.faction === "Neutral" && "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400",
                        )}
                      >
                        {h.faction}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm">
                      {ruleset ? (
                        <span className={cn(!group?.confirmed && "text-muted-foreground")} title={group?.confirmed ? undefined : "Not verified yet"}>
                          {ruleset}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {st?.error ? <span className="text-red-500">{st.error}</span> : st?.fetchedAt ? timeAgo(st.fetchedAt) : tracked.has(h.id) ? "pending" : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{st?.itemCount || "—"}</TableCell>
                    <TableCell className="text-right">
                      {tracked.has(h.id) && (
                        <div className="flex justify-end gap-1">
                          <Button variant={houseId === h.id ? "secondary" : "ghost"} size="sm" onClick={() => setHouse(h.id)}>
                            {houseId === h.id ? "Active" : "Use"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={refresh.isPending || status.data?.refreshing}
                            onClick={() => refresh.mutate(h.id)}
                          >
                            Snapshot now
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {refresh.isError && (
          <Alert variant="destructive">
            <AlertTitle>Snapshot failed</AlertTitle>
            <AlertDescription>{refresh.error.message}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function RecipesCard() {
  const status = useStatus();
  const qc = useQueryClient();
  const start = useMutation({
    mutationFn: api.importRecipes,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["status"] }),
  });
  const s = status.data;
  const wasImporting = useRef(false);
  // When an import finishes, reload recipe + item data
  useEffect(() => {
    if (s?.importing) wasImporting.current = true;
    else if (s && wasImporting.current) {
      wasImporting.current = false;
      void qc.invalidateQueries({ queryKey: ["recipes"] });
      void qc.invalidateQueries({ queryKey: ["items"] });
    }
  }, [s, qc]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recipe data</CardTitle>
        <CardDescription>
          Recipes, reagents and item names are read from the WoW: Forever client tables on wago.tools (SkillLineAbility, SpellReagents, SpellEffect, ItemSparse…).
          Re-import after a game patch.
        </CardDescription>
        <CardAction>
          <Button size="sm" disabled={s?.importing || start.isPending} onClick={() => start.mutate()}>
            {s?.importing ? <Loader2 className="animate-spin" /> : <Download />}
            {s?.recipes ? "Re-import" : "Import"}
          </Button>
        </CardAction>
      </CardHeader>
      {(!!s?.importLog.length || start.isError) && (
        <CardContent>
          {start.isError && <p className="mb-2 text-sm text-red-500">{start.error.message}</p>}
          <pre className="bg-muted/50 max-h-48 overflow-auto rounded-md p-3 text-xs leading-relaxed">{s?.importLog.join("\n")}</pre>
        </CardContent>
      )}
    </Card>
  );
}

function AddonCard() {
  const status = useStatus();
  const qc = useQueryClient();
  const write = useMutation({
    mutationFn: api.addonWrite,
    onSettled: () => qc.invalidateQueries({ queryKey: ["status"] }),
  });
  const a = status.data?.addon;
  return (
    <Card>
      <CardHeader>
        <CardTitle>In-game addon</CardTitle>
        <CardDescription>
          Writes the preferred house&apos;s prices into WoW&apos;s AddOns folder for the Forever Crafter addon, a CraftProfit price source. The game reads
          it at login or after <code>/reload</code>; the first install needs a client restart.
        </CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" disabled={!a?.enabled || write.isPending} onClick={() => write.mutate()}>
            {write.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Write now
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2">
        {!a && <p className="text-muted-foreground text-sm">Loading…</p>}
        {a && !a.enabled && <Ok ok={false}>Off: set WOW_ADDONS_DIR in .env (on a Mac the default folder was not found).</Ok>}
        {a?.enabled && !a.error && (
          <Ok ok={!!a.lastWrittenAt}>
            {a.lastWrittenAt
              ? `Writing house ${a.houseId} to ${a.dir}/ForeverCrafter · last written ${timeAgo(a.lastWrittenAt)}`
              : `Will write to ${a.dir}/ForeverCrafter after the first snapshot`}
          </Ok>
        )}
        {a?.enabled && a.error && (
          <p className="text-sm text-red-500">
            {a.error}
            {a.dir && <span className="text-muted-foreground"> · {a.dir}/ForeverCrafter</span>}
          </p>
        )}
        {write.isError && <p className="text-sm text-red-500">{write.error.message}</p>}
      </CardContent>
    </Card>
  );
}

function PricingCard() {
  const { ahCutPct, setAhCut } = useSettings();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pricing</CardTitle>
        <CardDescription>How reagent costs and sale prices are worked out.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-6">
        <div className="space-y-1.5">
          <Label>Price basis</Label>
          <BasisSelect />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cut">AH cut %</Label>
          <Input id="cut" type="number" min={0} max={100} step={0.5} className="h-8 w-24" value={ahCutPct} onChange={(e) => setAhCut(Number(e.target.value))} />
        </div>
        <p className="text-muted-foreground max-w-md text-xs leading-relaxed">
          The 10th percentile ignores a few cheap outlier listings, so it's closer to what buying a full stack really costs. Classic took a 5% cut on sales;
          check that Forever matches. Deposits aren't counted since they're refunded when an item sells.
        </p>
      </CardContent>
    </Card>
  );
}

function VendorCard() {
  const { map: items } = useItems();
  const { reagentIds } = useRecipeIndex();
  const vendor = useVendorPrices();
  const { vendorOverrides, setVendorOverride, addVendorItem, removeVendorItem, resetVendorList } = useSettings();
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const ids = new Set(vendor.ids);
    const out = [];
    for (const id of reagentIds) {
      const item = items.get(id);
      if (item && !ids.has(id) && item.name.toLowerCase().includes(q)) out.push(item);
      if (out.length >= 8) break;
    }
    return out;
  }, [query, reagentIds, items, vendor.ids]);

  const rows = vendor.ids.map((id) => ({ id, item: items.get(id) })).sort((a, b) => Number(!a.item) - Number(!b.item) || (a.item?.name ?? "").localeCompare(b.item?.name ?? "") || a.id - b.id);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Vendor reagents</CardTitle>
        <CardDescription>
          Reagents a vendor sells (thread, vials, flux, dyes…). Their vendor price is used whenever it's cheaper than the auction house. The starter list comes
          from Classic, so check it against Forever's vendors. Prices default to the client's BuyPrice; override any you see differently in game.
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={resetVendorList}>
            <RotateCcw /> Reset
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="relative max-w-sm">
          <Input className="h-8" placeholder="Add a reagent by name…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {!!suggestions.length && (
            <div className="bg-popover absolute z-10 mt-1 w-full rounded-md border p-1 shadow-md">
              {suggestions.map((item) => (
                <button
                  key={item.id}
                  className="hover:bg-accent flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm"
                  onClick={() => {
                    addVendorItem(item.id);
                    setQuery("");
                  }}
                >
                  <span>{item.name}</span>
                  <Plus className="size-4" />
                </button>
              ))}
            </div>
          )}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead className="text-right">Client price</TableHead>
              <TableHead>Your price (per unit)</TableHead>
              <TableHead className="text-right">Used</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ id, item }) => {
              const clientUnit = item && item.buyPrice > 0 ? item.buyPrice / Math.max(1, item.vendorStack) : null;
              const override = vendorOverrides[id];
              const draft = drafts[id] ?? (override != null ? formatMoney(override) : "");
              const commit = () => {
                const v = draft.trim() ? parseMoney(draft) : null;
                setVendorOverride(id, v);
                setDrafts(({ [id]: _drop, ...rest }) => rest);
              };
              return (
                <TableRow key={id}>
                  <TableCell>{item ? <ItemName id={id} item={item} /> : <span className="text-muted-foreground">Item #{id} (not in this build)</span>}</TableCell>
                  <TableCell className="text-right">
                    <Money value={clientUnit} />
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-7 w-32"
                      placeholder="e.g. 10s"
                      value={draft}
                      onChange={(e) => setDrafts((d) => ({ ...d, [id]: e.target.value }))}
                      onBlur={commit}
                      onKeyDown={(e) => e.key === "Enter" && commit()}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={vendor.prices[id]} />
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => removeVendorItem(id)}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const status = useStatus();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-muted-foreground text-sm">Data sources, auction houses and pricing rules.</p>
      </div>
      {status.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Can't reach the local server</AlertTitle>
          <AlertDescription>Start it with npm run dev and reload. ({status.error.message})</AlertDescription>
        </Alert>
      ) : (
        <>
          <StatusCard />
          <RecipesCard />
          <HousesCard />
          <AddonCard />
          <PricingCard />
          <VendorCard />
        </>
      )}
    </div>
  );
}
