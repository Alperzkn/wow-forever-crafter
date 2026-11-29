/**
 * Renders the game's spell description templates ("Increases run speed by $s1% for $d.")
 * into plain text, the way an in-game tooltip does. Only the token families that appear in
 * item effects are handled; anything unknown becomes "?" instead of leaking the template.
 */

export interface SpellTextContext {
  /** Effect base points by EffectIndex (0-based) */
  points: number[];
  /** EffectAuraPeriod in ms by EffectIndex (0-based); 0 when none */
  periods: number[];
  /** Spell duration in ms, or null */
  durationMs: number | null;
  /** Resolve another spell referenced as $<id>s1; returns its context or null */
  lookup?: (spellId: number) => SpellTextContext | null;
  /** Description template of another spell, for $@spelldesc<id> references */
  describe?: (spellId: number) => string | null;
  /** Name of another spell, for $@spellname<id> references */
  name?: (spellId: number) => string | null;
}

const trim = (n: number) => String(Number(n.toFixed(1)));

export function formatDuration(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${trim(s)} sec`;
  const m = s / 60;
  if (m < 60) return `${trim(m)} min`;
  const h = m / 60;
  return `${trim(h)} ${h === 1 ? "hour" : "hours"}`;
}

const num = (v: number) => Math.abs(Math.round(v));
const DEFAULT_TICK_MS = 5000;
const MAX_DESC_DEPTH = 3;

/** Token families that resolve to a number: $s1 $m1 $M1 $w1 $b1 $x1 (points), $t1 (period, sec), $o1 (total over duration). */
function numericToken(kind: string, index: number, ctx: SpellTextContext): number | null {
  const i = index - 1;
  switch (kind) {
    case "t": {
      const p = ctx.periods[i];
      return p > 0 ? p / 1000 : null;
    }
    case "o": {
      // Periodic auras without an explicit period (food, drink, bandages) tick every 5 seconds.
      const p = ctx.periods[i] > 0 ? ctx.periods[i] : DEFAULT_TICK_MS;
      const v = ctx.points[i];
      if (v == null || ctx.durationMs == null) return null;
      return v * (ctx.durationMs / p);
    }
    default: {
      const v = ctx.points[i];
      return v == null ? null : v;
    }
  }
}

// $lone:many;  |  $/10;s1 $*2;S1 (scaled)  $1279976s1 (other spell)  $s1 $d1 …  |  $<name>  |  anything else
const TOKEN = /\$l([^:;]*):([^;]*);|\$(?:([/*])(\d+);)?(\d+)?([sSmMwbxtod])(\d*)(?![A-Za-z])|\$<[^>]*>|\$[@\w]\w*/g;
// $?cond[A]?cond2[B]…[else]  and  $?$PL<24[6]?$PL<38[11][34] (level-scaled values)
const CONDITIONAL = /\$\?(\??[^[\]]*)\[([^\]]*)\]((?:\?\??[^[\]]*\[[^\]]*\])*)\[([^\]]*)\]/g;
const SPELLDESC = /\$@spelldesc(\d+)/g;
const SPELLNAME = /\$@spellname(\d+)/g;
const SPELLICON = /\$@spellicon(\d+)/g;

function render(template: string, ctx: SpellTextContext, depth: number): string {
  let lastNumber: number | null = null;

  const substitute = (text: string) =>
    text.replace(TOKEN, (_match, one?: string, many?: string, op?: string, factor?: string, spellId?: string, kind?: string, idx?: string) => {
      if (one !== undefined) return lastNumber === 1 ? one : (many ?? "");
      if (!kind) return "?";
      let c: SpellTextContext | null = ctx;
      if (spellId) c = ctx.lookup?.(Number(spellId)) ?? null;
      if (!c) return "?";
      const index = idx ? Number(idx) : 1;
      if (kind === "d") return c.durationMs == null ? "?" : formatDuration(c.durationMs);
      let v = numericToken(kind, index, c);
      if (v == null) return "?";
      if (op === "/") v /= Number(factor);
      if (op === "*") v *= Number(factor);
      lastNumber = num(v);
      return String(lastNumber);
    });

  let out = template
    .replace(SPELLICON, "")
    .replace(SPELLNAME, (_m, id: string) => ctx.name?.(Number(id)) ?? "?")
    // $@spelldesc434 → that spell's own rendered description (or nothing)
    .replace(SPELLDESC, (_m, id: string) => {
      if (depth >= MAX_DESC_DEPTH) return "";
      const spellId = Number(id);
      const tpl = ctx.describe?.(spellId);
      if (!tpl) return "";
      const sub = ctx.lookup?.(spellId) ?? { points: [], periods: [], durationMs: null };
      return render(tpl, { ...sub, lookup: sub.lookup ?? ctx.lookup, describe: sub.describe ?? ctx.describe, name: sub.name ?? ctx.name }, depth + 1).trim();
    })
    // conditionals: level comparisons ($?$PL<24[…] / $??<24[…]) read best at max level (the else branch); others take the first branch
    .replace(CONDITIONAL, (_m, cond: string, first: string, _rest: string, last: string) => (cond.includes("<") ? last : first))
    // ${ arithmetic with tokens }
    .replace(/\$\{([^}]*)\}/g, (_, expr: string) => {
      const inner = substitute(expr);
      if (!/^[\d\s+\-*/().]+$/.test(inner)) return "?";
      try {
        const v = Number(new Function(`return (${inner});`)());
        if (!Number.isFinite(v)) return "?";
        lastNumber = num(v);
        return String(lastNumber);
      } catch {
        return "?";
      }
    });
  out = substitute(out);
  return out.replace(/\r\n/g, "\n").replace(/ {2,}/g, " ").trim();
}

export function renderSpellText(template: string, ctx: SpellTextContext): string {
  return render(template, ctx, 0);
}
