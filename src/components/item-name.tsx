import { cn } from "@/lib/utils";
import type { ItemInfo } from "@shared/types.ts";
import { ItemIcon } from "@/components/item-icon";
import { ItemTooltip } from "@/components/item-tooltip";

const QUALITY = ["text-q0", "text-q1", "text-q2", "text-q3", "text-q4", "text-q5"];

/** Item icon and name in its quality colour, with the hover tooltip and a Wowhead link (works with a VPN where Wowhead is blocked). */
export function ItemName({ item, id, className }: { item?: ItemInfo; id: number; className?: string }) {
  // quality -1 = placeholder for an item no public table names; shown muted, never in a real quality colour
  const quality = item && item.quality >= 0 ? (QUALITY[item.quality] ?? "text-q1") : "text-muted-foreground";
  return (
    <ItemTooltip id={id} item={item}>
      <span className="inline-flex max-w-full items-center gap-1.5">
        <ItemIcon icon={item?.icon} size={20} />
        <a
          href={`https://www.wowhead.com/forever/item=${id}`}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={cn("font-medium hover:underline", quality, className)}
        >
          {item?.name ?? `Item #${id}`}
        </a>
      </span>
    </ItemTooltip>
  );
}
