import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** One line in a chart tooltip: a colour swatch, a name and a value. */
export interface ChartTooltipRow {
  name: string;
  value: ReactNode;
  color?: string;
  muted?: boolean;
}

/**
 * Themed popover for Recharts' <Tooltip content={...}>. Recharts' default content hard-codes grey text and a
 * light cursor, which disappear on the dark theme; this one uses the popover tokens like every other overlay.
 */
export function ChartTooltipBox({ title, rows, footer, className }: { title: ReactNode; rows: ChartTooltipRow[]; footer?: ReactNode; className?: string }) {
  return (
    <div className={cn("bg-popover text-popover-foreground border-border min-w-36 rounded-md border px-3 py-2 text-xs shadow-md", className)}>
      <div className="font-medium">{title}</div>
      {rows.length > 0 && (
        <dl className="mt-1.5 space-y-1">
          {rows.map((r) => (
            <div key={r.name} className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground flex items-center gap-1.5">
                {r.color && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: r.color }} />}
                {r.name}
              </dt>
              <dd className={cn("tabular-nums", r.muted && "text-muted-foreground")}>{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {footer && <div className="text-muted-foreground mt-1.5">{footer}</div>}
    </div>
  );
}

/** Hover cursor for bar charts: a soft band instead of Recharts' light-grey block. */
export const BAR_CURSOR = { fill: "var(--muted)", fillOpacity: 0.5, stroke: "none" } as const;
/** Hover cursor for line charts: a thin dashed guide line. */
export const LINE_CURSOR = { stroke: "var(--muted-foreground)", strokeDasharray: "3 3", strokeWidth: 1 } as const;
