import type { ItemStats } from "../../shared/types.ts";
import type { RawAuction } from "./blizzard.ts";

interface Listing {
  unit: number;
  qty: number;
}

/** Unit buyout of a listing, or null for bid-only listings. */
export function unitBuyout(a: RawAuction): number | null {
  if (a.unit_price != null && a.unit_price > 0) return a.unit_price;
  if (a.buyout != null && a.buyout > 0 && a.quantity > 0) return a.buyout / a.quantity;
  return null;
}

/** Quantity-weighted percentile over listings sorted by unit price. */
function weightedPercentile(sorted: Listing[], total: number, pct: number): number {
  const target = Math.max(1, Math.ceil(total * pct));
  let seen = 0;
  for (const l of sorted) {
    seen += l.qty;
    if (seen >= target) return l.unit;
  }
  return sorted[sorted.length - 1].unit;
}

/** Turn raw auctions (any mix of item auctions and commodities) into per-item stats. */
export function aggregateAuctions(auctions: Iterable<RawAuction>): Record<string, ItemStats> {
  const byItem = new Map<number, Listing[]>();
  for (const a of auctions) {
    const unit = unitBuyout(a);
    const id = a.item?.id;
    if (unit == null || !id || !(a.quantity > 0)) continue;
    let list = byItem.get(id);
    if (!list) byItem.set(id, (list = []));
    list.push({ unit, qty: a.quantity });
  }

  const out: Record<string, ItemStats> = {};
  for (const [id, list] of byItem) {
    list.sort((x, y) => x.unit - y.unit);
    const quantity = list.reduce((s, l) => s + l.qty, 0);
    out[id] = {
      min: Math.round(list[0].unit),
      p10: Math.round(weightedPercentile(list, quantity, 0.1)),
      median: Math.round(weightedPercentile(list, quantity, 0.5)),
      quantity,
      listings: list.length,
    };
  }
  return out;
}
