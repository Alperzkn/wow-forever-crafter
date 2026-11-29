import { useState } from "react";
import { iconUrl } from "@shared/icons.ts";
import { cn } from "@/lib/utils";

/**
 * Item icon from Blizzard's render CDN (works from Turkey, unlike Wowhead). Renders nothing when the
 * item has no known icon or the image fails to load, so names never get a broken-image box.
 */
export function ItemIcon({ icon, size = 20, className }: { icon: string | null | undefined; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = iconUrl(icon, size > 36 ? 56 : 36);
  if (!src || failed) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={cn("border-border bg-muted inline-block shrink-0 rounded-sm border align-middle", className)}
    />
  );
}
