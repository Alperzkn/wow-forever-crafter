import type { ReactNode } from "react";
import type { ItemDetails, ItemInfo } from "@shared/types.ts";
import { ItemIcon } from "@/components/item-icon";
import { Money } from "@/components/money";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, useItemDetails, useItemRecipeIndex, usePrices, useRecipeIndex, useVendorPrices } from "@/lib/api";
import { cn } from "@/lib/utils";

const QUALITY = ["text-q0", "text-q1", "text-q2", "text-q3", "text-q4", "text-q5"];

const BONDING: Record<number, string> = {
  1: "Binds when picked up",
  2: "Binds when equipped",
  3: "Binds when used",
  4: "Quest Item",
};

const TRIGGER_PREFIX = { use: "Use: ", equip: "Equip: ", proc: "Chance on hit: ", other: "" } as const;

/**
 * Wowhead-style hover card for an item: client data (levels, binding, effects, vendor prices),
 * the selected house's auction stats, and which recipes make or use it.
 * Wraps any trigger element; the body only loads once the tooltip opens.
 */
export function ItemTooltip({ id, item, children }: { id: number; item?: ItemInfo; children: ReactNode }) {
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="right"
        align="start"
        sideOffset={8}
        className="bg-popover text-popover-foreground border-border max-w-sm space-y-2 rounded-md border p-3 text-left text-xs text-pretty shadow-md"
      >
        <ItemTooltipBody id={id} item={item} />
      </TooltipContent>
    </Tooltip>
  );
}

function ItemTooltipBody({ id, item }: { id: number; item?: ItemInfo }) {
  const details = useItemDetails(id);
  const prices = usePrices();
  const vendor = useVendorPrices();
  const { byProduct, byReagent } = useItemRecipeIndex();
  const { professions } = useRecipeIndex();

  const d: ItemDetails | undefined = details.data;
  const name = d?.name ?? item?.name ?? `Item #${id}`;
  const quality = d?.quality ?? item?.quality;
  const itemLevel = d?.itemLevel ?? item?.itemLevel ?? 0;
  const sellPrice = d?.sellPrice ?? item?.sellPrice ?? 0;
  const vendorUnit = vendor.prices[id];
  const entry = prices.data?.items[id];
  const crafters = byProduct.get(id) ?? [];
  const usedIn = byReagent.get(id)?.length ?? 0;
  const noDetails = details.isError && details.error instanceof ApiError && details.error.status === 404;

  return (
    // Clicks inside the card (the Wowhead link) must not reach the table row or dialog behind it.
    <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
      <div>
        <div className="flex items-start gap-2">
          <ItemIcon icon={item?.icon} size={36} className="mt-0.5" />
          <div className="min-w-0">
            <div className={cn("text-sm font-semibold", quality != null && quality >= 0 ? (QUALITY[quality] ?? "text-q1") : "text-muted-foreground")}>{name}</div>
            <div className="text-muted-foreground">
              {itemLevel > 0 && <span>Item level {itemLevel}</span>}
              {d && d.requiredLevel > 0 && <span> · Requires level {d.requiredLevel}</span>}
            </div>
          </div>
        </div>
        {d && BONDING[d.bonding] && <div>{BONDING[d.bonding]}</div>}
        {d && (d.className || d.inventoryType || d.stackable > 1) && (
          <div className="text-muted-foreground">
            {[d.className, d.subclassName].filter(Boolean).join(" · ")}
            {d.inventoryType && ` · ${d.inventoryType}`}
            {d.stackable > 1 && ` · Max stack ${d.stackable}`}
          </div>
        )}
        {d?.requiredSkill && (
          <div>
            Requires {d.requiredSkill.name}
            {d.requiredSkill.rank > 0 && ` (${d.requiredSkill.rank})`}
          </div>
        )}
      </div>

      {d && d.effects.length > 0 && (
        <div className="space-y-1">
          {d.effects.map((e, i) => (
            <p key={i} className="whitespace-pre-line text-emerald-500">
              {TRIGGER_PREFIX[e.trigger]}
              {e.text}
            </p>
          ))}
        </div>
      )}

      {d?.description && <p className="whitespace-pre-line text-amber-300 italic">{d.description}</p>}

      {details.isLoading && <p className="text-muted-foreground">Loading…</p>}
      {noDetails && <p className="text-muted-foreground">Run the recipe import to get tooltip details.</p>}

      {(sellPrice > 0 || vendorUnit != null) && (
        <div className="text-muted-foreground">
          {sellPrice > 0 && (
            <div>
              Sells to vendor for <Money value={sellPrice} />
            </div>
          )}
          {vendorUnit != null && (
            <div>
              Vendor price <Money value={vendorUnit} />
            </div>
          )}
        </div>
      )}

      {prices.data && (
        <div>
          <div className="text-muted-foreground mb-0.5 font-medium">{prices.data.houseName}</div>
          {entry ? (
            <>
              <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
                <dt className="text-muted-foreground">Lowest</dt>
                <dd className="text-right">
                  <Money value={entry.min} />
                </dd>
                <dt className="text-muted-foreground">10th pct</dt>
                <dd className="text-right">
                  <Money value={entry.p10} />
                </dd>
                <dt className="text-muted-foreground">Median</dt>
                <dd className="text-right">
                  <Money value={entry.median} />
                </dd>
                <dt className="text-muted-foreground">Market (14d)</dt>
                <dd className="text-right">
                  <Money value={entry.market} />
                </dd>
              </dl>
              <div className="text-muted-foreground tabular-nums">
                {entry.listings} listings · {entry.quantity.toLocaleString("en-US")} units
                {entry.trend != null && (
                  <span className={cn(entry.trend > 0 ? "text-emerald-500" : entry.trend < 0 ? "text-red-500" : "")}>
                    {" "}
                    · 24h {entry.trend > 0 ? "+" : ""}
                    {Math.round(entry.trend)}%
                  </span>
                )}
              </div>
            </>
          ) : (
            <div className="text-muted-foreground">Not listed on this house</div>
          )}
        </div>
      )}

      {(crafters.length > 0 || usedIn > 0) && (
        <div className="text-muted-foreground">
          {crafters.slice(0, 3).map((r) => (
            <div key={r.spellId}>
              Crafted by {r.name}
              {professions.get(r.professionId) && ` (${professions.get(r.professionId)!.name}${r.skill ? `, skill ${r.skill}` : ""})`}
            </div>
          ))}
          {usedIn > 0 && <div>Used in {usedIn} recipe{usedIn === 1 ? "" : "s"}</div>}
        </div>
      )}

      <div className="text-muted-foreground border-border border-t pt-1">
        Item #{id} ·{" "}
        <a href={`https://www.wowhead.com/forever/item=${id}`} target="_blank" rel="noreferrer" className="hover:underline">
          Wowhead
        </a>
      </div>
    </div>
  );
}
