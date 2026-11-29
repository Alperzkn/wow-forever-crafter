/** Blizzard's public icon CDN. Icon names come from the client's ManifestInterfaceData (lowercased, no .blp). */
export const ICON_CDN = "https://render.worldofwarcraft.com/eu/icons";

export function iconUrl(icon: string | null | undefined, size: 36 | 56 = 56): string | null {
  if (!icon) return null;
  return `${ICON_CDN}/${size}/${icon.toLowerCase()}.jpg`;
}
