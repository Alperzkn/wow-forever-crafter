import { config } from "../config.ts";

/**
 * Minimal Battle.net Game Data / Profile API client for WoW: Forever.
 *
 * Forever is undocumented. What is known (community-probed, Nov 2026):
 *  - namespaces: static-forever-{region}, dynamic-forever-{region}, profile-forever-{region}
 *  - realms are replaced by rulesets: /data/wow/ruleset/index
 *  - auction index needs a trailing slash: /data/wow/ruleset/{id}/auctions/
 *  - the ruleset in the path is ignored; the auction house id decides which market you get
 */

export class BlizzardError extends Error {
  constructor(
    message: string,
    public status: number,
    public url: string,
  ) {
    super(message);
  }
}

let token: { value: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  if (!config.clientId || !config.clientSecret) {
    throw new BlizzardError("BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET are not set in .env", 401, "oauth");
  }
  const res = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) {
    throw new BlizzardError(`OAuth failed (${res.status}): ${(await res.text()).slice(0, 200)}`, res.status, "oauth");
  }
  const body = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return token.value;
}

export type NamespaceKind = "static" | "dynamic" | "profile";

export function namespace(kind: NamespaceKind) {
  return `${kind}-forever-${config.region}`;
}

export async function apiGet<T>(pathname: string, kind: NamespaceKind, attempt = 0): Promise<T> {
  const url = new URL(`https://${config.region}.api.blizzard.com${pathname}`);
  url.searchParams.set("namespace", namespace(kind));
  url.searchParams.set("locale", "en_US");
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${await getToken()}`, "Accept-Encoding": "gzip" },
    });
  } catch (err) {
    // Network-level failure ("fetch failed": reset, timeout, DNS). Retry with backoff.
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      return apiGet<T>(pathname, kind, attempt + 1);
    }
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    throw new BlizzardError(`Network error for ${url.pathname}: ${cause?.code ?? cause?.message ?? (err as Error).message}`, 0, url.toString());
  }
  if (res.status === 401 && attempt === 0) {
    token = null;
    return apiGet<T>(pathname, kind, attempt + 1);
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    return apiGet<T>(pathname, kind, attempt + 1);
  }
  if (!res.ok) {
    throw new BlizzardError(`${res.status} ${res.statusText} for ${url.pathname}`, res.status, url.toString());
  }
  return (await res.json()) as T;
}

// ---- Response shapes (only the fields we use) ----

export interface RawAuction {
  id: number;
  item: { id: number };
  quantity: number;
  buyout?: number;
  bid?: number;
  unit_price?: number;
  time_left?: string;
}

export interface AuctionIndexResponse {
  auctions?: { id: number; name?: string; key?: { href: string } }[];
}

export interface AuctionHouseResponse {
  id: number;
  name?: string;
  auctions?: RawAuction[];
}

export interface CommoditiesResponse {
  auctions?: RawAuction[];
}
