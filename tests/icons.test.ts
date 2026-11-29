import { describe, expect, it } from "vitest";
import { iconUrl } from "../shared/icons.ts";

describe("iconUrl", () => {
  it("builds the Blizzard render CDN URL for an icon name", () => {
    expect(iconUrl("inv_potion_95")).toBe("https://render.worldofwarcraft.com/eu/icons/56/inv_potion_95.jpg");
    expect(iconUrl("INV_Potion_95", 36)).toBe("https://render.worldofwarcraft.com/eu/icons/36/inv_potion_95.jpg");
  });
  it("returns null for a missing icon", () => {
    expect(iconUrl("")).toBeNull();
    expect(iconUrl(null)).toBeNull();
    expect(iconUrl(undefined)).toBeNull();
  });
});
