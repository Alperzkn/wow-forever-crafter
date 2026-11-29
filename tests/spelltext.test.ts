import { describe, expect, it } from "vitest";
import { formatDuration, renderSpellText, type SpellTextContext } from "../shared/spelltext.ts";

const ctx = (p: Partial<SpellTextContext> = {}): SpellTextContext => ({ points: [], periods: [], durationMs: null, ...p });

describe("formatDuration", () => {
  it("uses sec, min and hour", () => {
    expect(formatDuration(15000)).toBe("15 sec");
    expect(formatDuration(120000)).toBe("2 min");
    expect(formatDuration(90000)).toBe("1.5 min");
    expect(formatDuration(3600000)).toBe("1 hour");
    expect(formatDuration(7200000)).toBe("2 hours");
  });
});

describe("renderSpellText", () => {
  it("fills $s1 and $d from the context", () => {
    expect(renderSpellText("Increases run speed by $s1% for $d1.", ctx({ points: [50], durationMs: 15000 }))).toBe("Increases run speed by 50% for 15 sec.");
    expect(renderSpellText("Stuns target for $d.", ctx({ durationMs: 3000 }))).toBe("Stuns target for 3 sec.");
  });
  it("supports $s2, $m1, $M1, $w1 and $t1, and negative points are shown as positive", () => {
    expect(renderSpellText("$s2% plus $m1, $M1, $w1 every $t1 sec", ctx({ points: [-12, 150], periods: [2000] }))).toBe("150% plus 12, 12, 12 every 2 sec");
  });
  it("computes $o1 as points times ticks over the duration", () => {
    expect(renderSpellText("Restores $o1 health over $d.", ctx({ points: [10], periods: [2000], durationMs: 10000 }))).toBe("Restores 50 health over 10 sec.");
  });
  it("defaults the tick period to 5 sec for $o1 when the effect has none (food and drink)", () => {
    expect(renderSpellText("Restores $o1 health over $d.", ctx({ points: [17], periods: [0], durationMs: 18000 }))).toBe("Restores 61 health over 18 sec.");
  });
  it("normalizes CRLF line breaks to LF", () => {
    expect(renderSpellText("Places a fermenter.\r\n\r\nMay be placed over a Mana Well.", ctx())).toBe("Places a fermenter.\n\nMay be placed over a Mana Well.");
  });
  it("picks singular or plural from the previous number", () => {
    expect(renderSpellText("Awards $s1 combo $lpoint:points;.", ctx({ points: [1] }))).toBe("Awards 1 combo point.");
    expect(renderSpellText("Awards $s1 combo $lpoint:points;.", ctx({ points: [2] }))).toBe("Awards 2 combo points.");
  });
  it("resolves cross-spell references through lookup", () => {
    const lookup = (id: number) => (id === 1279976 ? ctx({ points: [7] }) : null);
    expect(renderSpellText("$1279976s1 Frost damage", ctx({ lookup }))).toBe("7 Frost damage");
  });
  it("takes the first branch of $?a conditionals and evaluates ${} arithmetic", () => {
    expect(renderSpellText("absorbing $?a14748[${$s1*2}][$s1] damage", ctx({ points: [20] }))).toBe("absorbing 40 damage");
  });
  it("replaces unknown tokens with ? and never throws", () => {
    expect(renderSpellText("Deals $PL damage to $<target>.", ctx())).toBe("Deals ? damage to ?.");
    expect(renderSpellText("Lasts $d.", ctx())).toBe("Lasts ?.");
  });
  it("inlines $@spelldesc references through describe and lookup (food items)", () => {
    const food = ctx({ points: [17], periods: [0], durationMs: 18000 });
    const c = ctx({
      describe: (id) => (id === 434 ? "Restores $o1 health over $d." : null),
      lookup: (id) => (id === 434 ? food : null),
    });
    expect(renderSpellText("$@spelldesc434 If you spend at least 10 sec eating, you gain 3 Strength.", c)).toBe(
      "Restores 61 health over 18 sec. If you spend at least 10 sec eating, you gain 3 Strength.",
    );
  });
  it("drops a $@spelldesc reference it cannot resolve instead of leaking it", () => {
    expect(renderSpellText("$@spelldesc434 Eat up. $@spelldesc1243969", ctx())).toBe("Eat up.");
  });
  it("applies $/N; and $*N; scaling prefixes", () => {
    expect(renderSpellText("Increases Rage by $/10;s1 and $*2;S1 more", ctx({ points: [250] }))).toBe("Increases Rage by 25 and 500 more");
  });
  it("resolves chained level conditionals to the final (max level) branch", () => {
    expect(renderSpellText("grants $??<24[6]??<38[11]??<52[20][34] increased Strength", ctx())).toBe("grants 34 increased Strength");
    const lookup = (id: number) => (id === 1230172 ? ctx({ points: [34] }) : null);
    expect(renderSpellText("grants $?$PL<24[6]?$PL<38[11]?$PL<52[20][$1230172s1] increased Strength", ctx({ lookup }))).toBe("grants 34 increased Strength");
  });
  it("renders $@spellname and drops $@spellicon", () => {
    const c = ctx({ name: (id) => (id === 5 ? "Quick Draw" : null), describe: (id) => (id === 5 ? "Fire a quick shot." : null) });
    expect(renderSpellText("Gain the ability:\n\n$@spellicon5$@spellname5\n$@spelldesc5", c)).toBe("Gain the ability:\n\nQuick Draw\nFire a quick shot.");
    expect(renderSpellText("Gain $@spellname9.", ctx())).toBe("Gain ?.");
  });
  it("resolves chained spell conditionals to the first branch", () => {
    expect(renderSpellText("Your casts of $?s2060[Greater Heal]?s5185[Healing Touch][Holy Light] in combat", ctx())).toBe(
      "Your casts of Greater Heal in combat",
    );
  });
  it("collapses doubled spaces left by the game text", () => {
    expect(renderSpellText("Stuns.  Lasts $d.", ctx({ durationMs: 2000 }))).toBe("Stuns. Lasts 2 sec.");
  });
});
