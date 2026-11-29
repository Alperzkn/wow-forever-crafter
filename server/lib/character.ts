import type { CharacterProfession, CharacterProfessionsResponse } from "../../shared/types.ts";
import { apiGet } from "./blizzard.ts";

interface RawTier {
  skill_points?: number;
  max_skill_points?: number;
  known_recipes?: { id: number; name: string }[];
}
interface RawProfession extends RawTier {
  profession?: { id: number; name: string };
  tiers?: RawTier[];
}
interface RawProfessions {
  primaries?: RawProfession[];
  secondaries?: RawProfession[];
}

/**
 * Forever characters are identified by first name + surname (unique per region).
 * They only show up in the API from level 10, after logging out.
 */
export function characterSlug(name: string, surname: string) {
  return `${name.trim()}-${surname.trim()}`.toLocaleLowerCase("en-US");
}

export function parseProfessions(raw: RawProfessions): CharacterProfession[] {
  const all = [...(raw.primaries ?? []), ...(raw.secondaries ?? [])];
  return all
    .filter((p) => p.profession)
    .map((p) => {
      // Retail-style responses nest recipes in tiers; Classic-style ones may put them on the profession itself.
      const tiers = p.tiers?.length ? p.tiers : [p];
      const known = new Map<number, string>();
      for (const t of tiers) for (const r of t.known_recipes ?? []) known.set(r.id, r.name);
      const skill = tiers.reduce<number | null>((m, t) => (t.skill_points != null ? Math.max(m ?? 0, t.skill_points) : m), null);
      const maxSkill = tiers.reduce<number | null>((m, t) => (t.max_skill_points != null ? Math.max(m ?? 0, t.max_skill_points) : m), null);
      return {
        id: p.profession!.id,
        name: p.profession!.name,
        skill,
        maxSkill,
        knownRecipes: [...known.entries()].map(([id, name]) => ({ id, name })),
      };
    });
}

export async function fetchCharacterProfessions(name: string, surname: string): Promise<CharacterProfessionsResponse> {
  const slug = encodeURIComponent(characterSlug(name, surname));
  const raw = await apiGet<RawProfessions>(`/profile/wow/character/${slug}/professions`, "profile");
  return { name: name.trim(), surname: surname.trim(), professions: parseProfessions(raw) };
}
