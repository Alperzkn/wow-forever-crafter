import type { TimeWindow } from "./types.ts";

/**
 * Labels for buy/sell windows. The server buckets by UTC weekday and UTC hour; these helpers
 * convert to the viewer's zone. When both halves are present the weekday is taken from the same
 * instant as the start hour, so a window that crosses midnight moves the weekday too.
 */
export interface ZoneOptions {
  locale?: string;
  timeZone?: string;
}

/** 2026-01-04 is a Sunday: weekday w at UTC hour h → that instant in the first week of 2026. */
const instant = (weekday: number, hour: number) => new Date(Date.UTC(2026, 0, 4 + weekday, hour));

const fmt = (opts: ZoneOptions | undefined, parts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(opts?.locale ?? undefined, { timeZone: opts?.timeZone, ...parts });

const weekdayOf = (d: Date, opts?: ZoneOptions) => fmt(opts, { weekday: "short" }).format(d);
const hourOf = (d: Date, opts?: ZoneOptions) => `${fmt(opts, { hour: "2-digit", hourCycle: "h23" }).format(d).padStart(2, "0")}:00`;

/** "HH:00" of a UTC hour in the viewer's zone. */
export function localHourLabel(utcHour: number, opts?: ZoneOptions): string {
  return hourOf(instant(0, utcHour), opts);
}

/** UTC hours 0–23 ordered so the list starts at the viewer's local midnight. */
export function localHourOrder(opts?: ZoneOptions): number[] {
  const localHour = (h: number) => Number(hourOf(instant(0, h), opts).slice(0, 2));
  return Array.from({ length: 24 }, (_, h) => h).sort((a, b) => localHour(a) - localHour(b));
}

/** Short weekday labels indexed by UTC weekday (0 = Sunday), converted at 12:00 UTC so the order is stable. */
export function localWeekdayLabels(opts?: ZoneOptions): string[] {
  return Array.from({ length: 7 }, (_, w) => weekdayOf(instant(w, 12), opts));
}

/** "Tue · 03:00–06:00", "Tue", "03:00–06:00" or "Learning", depending on which halves are ready. */
export function formatWindow(w: TimeWindow, opts?: ZoneOptions): string {
  const hasDay = w.weekdayReady && w.weekday != null;
  const hasHour = w.hourReady && w.hour != null;
  if (!hasDay && !hasHour) return "Learning";
  const start = instant(hasDay ? (w.weekday as number) : 0, hasHour ? (w.hour as number) : 12);
  const parts: string[] = [];
  if (hasDay) parts.push(weekdayOf(start, opts));
  if (hasHour) {
    const end = new Date(start.getTime() + 3 * 3_600_000);
    parts.push(`${hourOf(start, opts)}–${hourOf(end, opts)}`);
  }
  return parts.join(" · ");
}
