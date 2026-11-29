import type { Copper } from "./types.ts";

export function splitMoney(copper: Copper) {
  const sign = copper < 0 ? -1 : 1;
  const abs = Math.round(Math.abs(copper));
  return { sign, gold: Math.floor(abs / 10000), silver: Math.floor((abs % 10000) / 100), copper: abs % 100 };
}

/** "12g 3s 4c" style text, dropping leading zero units. */
export function formatMoney(copper: Copper | null | undefined): string {
  if (copper == null || !Number.isFinite(copper)) return "—";
  const { sign, gold, silver, copper: c } = splitMoney(copper);
  const parts: string[] = [];
  if (gold) parts.push(`${gold.toLocaleString("en-US")}g`);
  if (gold || silver) parts.push(`${silver}s`);
  parts.push(`${c}c`);
  return (sign < 0 ? "-" : "") + parts.join(" ");
}

/** Parse "1g 20s", "1.5g", "250s", "30c" or plain copper into copper. Returns null if unparseable. */
export function parseMoney(input: string): Copper | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  if (/^-?\d+$/.test(s)) return Number(s);
  const re = /(-?\d+(?:\.\d+)?)\s*([gsc])/g;
  let total = 0;
  let matched = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    matched = true;
    const v = Number(m[1]);
    total += m[2] === "g" ? v * 10000 : m[2] === "s" ? v * 100 : v;
  }
  return matched ? Math.round(total) : null;
}
