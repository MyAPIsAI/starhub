export const regionFeatureKeys = [
  "registration",
  "password_login",
  "sms",
  "email",
  "payments",
  "relay",
  "smart_routing",
] as const;
export type RegionFeatureKey = (typeof regionFeatureKeys)[number];
export interface RegionProfile {
  id: string;
  name: string;
  default_language: string;
  supported_languages: string;
  currency: string;
  timezone: string;
  country_code: string;
  allowed_vendors: string;
  allowed_models: string;
  auth_plugins: string;
  payment_plugins: string;
  legal_version: string;
  feature_flags: string;
  enabled: boolean;
  revision: number;
  created_at: number;
  updated_at: number;
}
export interface RegionProfileOverview {
  active_id: string;
  profile: RegionProfile;
  persisted: boolean;
  policy_available: boolean;
  accounting_currency: string;
  country_calling_code: number;
  password_login_allowed: boolean;
  phone_login_available: boolean;
  history:
    | {
        profile_id: string;
        revision: number;
        feature_flags: string;
        actor_id: string;
        created_at: number;
        kind: "observed" | "features" | "profile";
      }[]
    | null;
}
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export function parseRegionFlags(value: string): Record<string, boolean> {
  const flags: unknown = JSON.parse(value);
  if (
    !object(flags) ||
    !Object.values(flags).every((value) => typeof value === "boolean")
  )
    throw Error("Invalid region feature flags");
  return flags as Record<string, boolean>;
}
export function parseRegionProfile(value: unknown): RegionProfile {
  if (
    !object(value) ||
    ![
      "id",
      "name",
      "default_language",
      "supported_languages",
      "currency",
      "timezone",
      "country_code",
      "allowed_vendors",
      "allowed_models",
      "auth_plugins",
      "payment_plugins",
      "legal_version",
      "feature_flags",
    ].every((key) => typeof value[key] === "string") ||
    typeof value.enabled !== "boolean" ||
    !integer(value.revision) ||
    !integer(value.created_at) ||
    !integer(value.updated_at)
  )
    throw Error("Invalid region profile");
  parseRegionFlags(value.feature_flags as string);
  return value as unknown as RegionProfile;
}
export function parseRegionProfileOverview(
  value: unknown,
): RegionProfileOverview {
  if (
    !object(value) ||
    typeof value.active_id !== "string" ||
    !value.active_id ||
    typeof value.persisted !== "boolean" ||
    typeof value.policy_available !== "boolean" ||
    typeof value.accounting_currency !== "string" ||
    !integer(value.country_calling_code) ||
    typeof value.password_login_allowed !== "boolean" ||
    typeof value.phone_login_available !== "boolean" ||
    !(value.history === null || Array.isArray(value.history))
  )
    throw Error("Invalid deployment region observation");
  const profile = parseRegionProfile(value.profile);
  if (value.persisted && profile.id !== value.active_id)
    throw Error("Region identity mismatch");
  const revisions = new Set<number>();
  for (const row of (value.history ?? []) as unknown[]) {
    if (
      !object(row) ||
      row.profile_id !== value.active_id ||
      !integer(row.revision) ||
      revisions.has(row.revision) ||
      !integer(row.created_at) ||
      typeof row.actor_id !== "string" ||
      !/^\d+$/.test(row.actor_id) ||
      typeof row.feature_flags !== "string" ||
      !["observed", "features", "profile"].includes(row.kind as string)
    )
      throw Error("Invalid region revision");
    parseRegionFlags(row.feature_flags);
    revisions.add(row.revision);
  }
  return value as unknown as RegionProfileOverview;
}
export function featureChanges(
  original: Record<string, boolean>,
  next: Record<string, boolean>,
): Partial<Record<RegionFeatureKey, boolean>> {
  return Object.fromEntries(
    regionFeatureKeys
      .filter((key) => (original[key] ?? true) !== (next[key] ?? true))
      .map((key) => [key, next[key] ?? true]),
  );
}
