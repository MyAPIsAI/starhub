import { apiGet } from "./api/http";

export interface StandardModelAvailability {
  id: string;
  available_groups: string[];
  channel_count: number;
  is_available: boolean;
}

export async function loadStandardModelAvailability(signal: AbortSignal) {
  const result: Record<string, StandardModelAvailability> = Object.create(null);
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const value = await apiGet<{
      total: number;
      page: number;
      page_size: number;
      items: StandardModelAvailability[];
    }>(`/api/plaza/models?page=${page}&page_size=100`, signal);
    if (
      !value ||
      !Number.isSafeInteger(value.total) ||
      value.total < 0 ||
      value.total > 100_000 ||
      value.page !== page ||
      value.page_size !== 100 ||
      !Array.isArray(value.items) ||
      (total !== undefined && total !== value.total) ||
      value.items.length !==
        Math.min(100, Math.max(0, value.total - (page - 1) * 100))
    )
      throw Error("Invalid or changing model availability catalog");
    total = value.total;
    for (const row of value.items) {
      if (
        !row ||
        typeof row.id !== "string" ||
        !row.id ||
        Object.prototype.hasOwnProperty.call(result, row.id) ||
        !Array.isArray(row.available_groups) ||
        !row.available_groups.every(
          (group) => typeof group === "string" && group.length > 0,
        ) ||
        !Number.isSafeInteger(row.channel_count) ||
        row.channel_count < 0 ||
        typeof row.is_available !== "boolean"
      )
        throw Error("Invalid model availability row");
      result[row.id] = row;
    }
    if (page * 100 >= total) return result;
  }
}
