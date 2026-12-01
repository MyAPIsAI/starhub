export const usageDimensions = [
  "token",
  "model",
  "vendor",
  "group",
  "call_type",
  "request_mode",
  "day",
  "hour",
] as const;
export type UsageDimension = (typeof usageDimensions)[number];
export type UsageMetric =
  "amount_nano" | "requests" | "tokens" | "input_tokens" | "output_tokens";
export interface UsageRow {
  value: string;
  requests: number;
  success: number;
  failed: number;
  cancelled: number;
  input_tokens: string;
  output_tokens: string;
  amount_nano: string;
  unfunded_nano: string;
}
export interface UsageReportData {
  from: number;
  until: number;
  timezone: string;
  time_basis: string;
  dimension: UsageDimension;
  rows: UsageRow[];
  total: UsageRow;
}
export const usageFilterKeys = [
  "model",
  "actual_model",
  "token_id",
  "group",
  "exact_group",
  "vendor",
  "call_type",
  "request_mode",
  "status",
  "query",
] as const;

export function validUsageWindow(from: number, until: number) {
  return (
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(until) &&
    from >= 0 &&
    until > from &&
    until - from <= 31 * 86400 &&
    until <= 253402300799
  );
}

export function readUsageReport(
  data: UsageReportData,
  from: number,
  until: number,
  dimension: UsageDimension,
) {
  if (
    !data ||
    data.from !== from ||
    data.until !== until ||
    data.dimension !== dimension ||
    data.timezone !== "UTC" ||
    data.time_basis !== "created_at" ||
    !Array.isArray(data.rows) ||
    ![data.total, ...data.rows].every(
      (row) =>
        row &&
        typeof row.value === "string" &&
        [
          row.amount_nano,
          row.unfunded_nano,
          row.input_tokens,
          row.output_tokens,
        ].every((v) => typeof v === "string" && /^\d{1,64}$/.test(v)) &&
        [row.requests, row.success, row.failed, row.cancelled].every(
          (v) => Number.isSafeInteger(v) && v >= 0,
        ) &&
        row.success + row.failed + row.cancelled <= row.requests,
    ) ||
    new Set(data.rows.map((row) => row.value)).size !== data.rows.length
  )
    throw Error("Invalid usage report scope or values");
  return data;
}

export function usageValue(row: UsageRow, metric: UsageMetric): bigint {
  return metric === "tokens"
    ? BigInt(row.input_tokens) + BigInt(row.output_tokens)
    : BigInt(row[metric]);
}

export function usageShare(value: string | bigint, total: string | bigint) {
  const denominator = BigInt(total);
  return denominator > 0n
    ? Number((BigInt(value) * 10000n) / denominator) / 100
    : 0;
}

export function usageDetails(
  search: URLSearchParams,
  dimension?: UsageDimension,
  value?: string,
) {
  const result = new URLSearchParams(search);
  result.delete("dimension");
  result.delete("range");
  result.delete("page");
  result.set("scope", "mine");
  result.set("range", "all");
  if (dimension && value !== undefined) {
    if (dimension === "hour" || dimension === "day") {
      const start =
        Date.parse(dimension === "day" ? `${value}T00:00:00Z` : value) / 1000;
      if (!Number.isFinite(start)) return null;
      result.set("from", String(Math.max(Number(search.get("from")), start)));
      result.set(
        "until",
        String(
          Math.min(
            Number(search.get("until")),
            start + (dimension === "day" ? 86400 : 3600),
          ),
        ),
      );
    } else {
      const key =
        dimension === "token"
          ? "token_id"
          : dimension === "model"
            ? "actual_model"
            : dimension === "group"
              ? "exact_group"
              : dimension;
      if (!value && key !== "actual_model" && key !== "exact_group")
        return null;
      if (key === "actual_model") result.delete("model");
      if (key === "exact_group") result.delete("group");
      result.set(key, value);
    }
  }
  return `/console/usage/logs?${result}`;
}

export function usageTimeline(
  rows: UsageRow[],
  from: number,
  until: number,
  dimension: "day" | "hour",
  metric: UsageMetric,
) {
  const step = dimension === "day" ? 86400 : 3600;
  const key = (time: number) =>
    new Date(time * 1000).toISOString().slice(0, dimension === "day" ? 10 : 13);
  const map = new Map(
    rows.map((row) => [row.value.slice(0, dimension === "day" ? 10 : 13), row]),
  );
  const points = [];
  for (let time = Math.floor(from / step) * step; time < until; time += step) {
    const row = map.get(key(time));
    const exact = row ? usageValue(row, metric).toString() : "0";
    points.push({
      date: key(time),
      exact,
      value: Number(exact) / (metric === "amount_nano" ? 1e9 : 1),
    });
  }
  return points;
}
