import { create } from "zustand";
export type RegionRuntime = {
  profile_id: string;
  revision: number;
  brand_name: string;
  brand_byline: string;
  canonical_origin: string;
  session_ttl_seconds: number;
  cookie_same_site: "lax" | "strict";
  cookie_secure_only: boolean;
  browser_content_allowed: boolean;
  browser_retention_seconds: number;
  responses_storage_allowed: boolean;
  async_content_allowed: boolean;
};
export function readRegionRuntime(v: unknown): RegionRuntime {
  const p = v as RegionRuntime;
  if (
    !p ||
    typeof p.profile_id !== "string" ||
    !p.profile_id ||
    !Number.isSafeInteger(p.revision) ||
    p.revision < 0 ||
    typeof p.brand_name !== "string" ||
    !p.brand_name.trim() ||
    typeof p.brand_byline !== "string" ||
    typeof p.canonical_origin !== "string" ||
    !Number.isSafeInteger(p.session_ttl_seconds) ||
    p.session_ttl_seconds < 300 ||
    p.session_ttl_seconds > 2592000 ||
    !["lax", "strict"].includes(p.cookie_same_site) ||
    !Number.isSafeInteger(p.browser_retention_seconds) ||
    p.browser_retention_seconds < 60 ||
    p.browser_retention_seconds > 86400 ||
    ![
      p.cookie_secure_only,
      p.browser_content_allowed,
      p.responses_storage_allowed,
      p.async_content_allowed,
    ].every((b) => typeof b === "boolean")
  )
    throw Error("Invalid region runtime policy");
  if (p.canonical_origin) {
    const u = new URL(p.canonical_origin);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.pathname !== "/" ||
      u.search ||
      u.hash
    )
      throw Error("Invalid canonical origin");
    return { ...p, canonical_origin: u.origin };
  }
  return p;
}
export const useRegionRuntime = create<{
  policy: RegionRuntime | null;
  resolved: boolean;
  apply: (v: unknown) => void;
}>((set) => ({
  policy: null,
  resolved: false,
  apply: (v) => {
    try {
      set({ policy: readRegionRuntime(v), resolved: true });
    } catch {
      set({ policy: null, resolved: true });
    }
  },
}));
export function readStoredContent(
  raw: string | null,
  ttl: number,
  now = Date.now(),
): unknown {
  try {
    const v = JSON.parse(raw ?? "null");
    return v &&
      Number.isSafeInteger(v.saved_at) &&
      v.saved_at <= now &&
      now - v.saved_at <= ttl * 1000
      ? v.value
      : null;
  } catch {
    return null;
  }
}
export function writeStoredContent(value: unknown, now = Date.now()) {
  return JSON.stringify({ saved_at: now, value });
}
