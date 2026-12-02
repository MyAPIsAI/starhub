export interface GroupRoutingPolicy {
  group_id: string;
  group_record_id: number;
  revision: number;
  revision_guard: true;
  max_resource_ratio: string;
  minimum_quality: "S0" | "S1" | "S2";
  price_tier: number | null;
  require_scored: boolean;
}
export function readGroupRoutingPolicy(
  value: unknown,
  group: string,
): GroupRoutingPolicy {
  const row = value as GroupRoutingPolicy;
  if (
    !row ||
    row.group_id !== group ||
    row.revision_guard !== true ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 0 ||
    !Number.isSafeInteger(row.group_record_id) ||
    row.group_record_id < 0 ||
    typeof row.require_scored !== "boolean" ||
    typeof row.max_resource_ratio !== "string" ||
    !["S0", "S1", "S2"].includes(row.minimum_quality) ||
    (row.price_tier !== null &&
      (!Number.isSafeInteger(row.price_tier) ||
        row.price_tier < 0 ||
        row.price_tier > 1000000))
  )
    throw Error("Unsupported group routing policy");
  return row;
}
