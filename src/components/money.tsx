import { splitMoney } from "@shared/money.ts";
import { cn } from "@/lib/utils";

/** Gold / silver / copper display, coloured like the game. */
export function Money({ value, className, colorize = false }: { value: number | null | undefined; className?: string; colorize?: boolean }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const { sign, gold, silver, copper } = splitMoney(value);
  const tone = colorize ? (value > 0 ? "text-emerald-500" : value < 0 ? "text-red-500" : "") : "";
  return (
    <span className={cn("inline-flex items-baseline gap-1 tabular-nums", tone, className)}>
      {sign < 0 && <span>−</span>}
      {gold > 0 && (
        <span>
          {gold.toLocaleString("en-US")}
          <span className="text-gold ml-px text-[0.8em]">g</span>
        </span>
      )}
      {(gold > 0 || silver > 0) && (
        <span>
          {silver}
          <span className="text-silver ml-px text-[0.8em]">s</span>
        </span>
      )}
      <span>
        {copper}
        <span className="text-copper ml-px text-[0.8em]">c</span>
      </span>
    </span>
  );
}
