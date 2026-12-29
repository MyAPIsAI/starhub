import type { QualityReportData, QualityRow } from "./quality-report";

export const qualityDetailBucketNames = [
  "0-2000",
  "2001-32000",
  "32001+",
  "unknown",
] as const;

export interface QualityUnitDetail {
  schema: "quality_unit_detail_v1";
  buckets: { name: string; samples: number; p95_ms: number | null }[];
  days: {
    date: string;
    requests: number;
    success: number;
    short_samples: number;
    short_p95_ms: number | null;
  }[];
  errors: { code: string; count: number }[];
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= 100000;
const timing = (value: unknown, samples: number) =>
  samples === 0
    ? value === null
    : typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export function readQualityUnitDetail(
  value: unknown,
  row: QualityRow,
  from: number,
  until: number,
): QualityUnitDetail {
  if (
    !object(value) ||
    value.schema !== "quality_unit_detail_v1" ||
    !Array.isArray(value.buckets) ||
    value.buckets.length !== 4 ||
    !Array.isArray(value.days) ||
    value.days.length > 32 ||
    !Array.isArray(value.errors)
  )
    throw Error("Invalid quality unit details");
  const names = new Set<string>();
  let samples = 0;
  for (const bucket of value.buckets) {
    if (
      !object(bucket) ||
      typeof bucket.name !== "string" ||
      !qualityDetailBucketNames.includes(
        bucket.name as (typeof qualityDetailBucketNames)[number],
      ) ||
      names.has(bucket.name) ||
      !count(bucket.samples) ||
      !timing(bucket.p95_ms, bucket.samples)
    )
      throw Error("Invalid quality presentation buckets");
    names.add(bucket.name);
    samples += bucket.samples;
  }
  if (samples !== row.buckets.reduce((sum, bucket) => sum + bucket.samples, 0))
    throw Error("Inconsistent quality presentation samples");
  let requests = 0,
    success = 0,
    shortSamples = 0,
    previous = "";
  for (const day of value.days) {
    if (
      !object(day) ||
      typeof day.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
      day.date <= previous ||
      !count(day.requests) ||
      day.requests === 0 ||
      !count(day.success) ||
      day.success > day.requests ||
      !count(day.short_samples) ||
      day.short_samples > day.success ||
      !timing(day.short_p95_ms, day.short_samples)
    )
      throw Error("Invalid quality daily statistics");
    const timestamp = Date.parse(`${day.date}T00:00:00Z`) / 1000;
    if (
      !Number.isSafeInteger(timestamp) ||
      new Date(timestamp * 1000).toISOString().slice(0, 10) !== day.date ||
      timestamp >= until ||
      timestamp + 86400 <= from
    )
      throw Error("Quality daily statistics outside window");
    previous = day.date;
    requests += day.requests;
    success += day.success;
    shortSamples += day.short_samples;
  }
  if (
    requests !== row.requests ||
    success !== row.success ||
    shortSamples !==
      value.buckets.find((bucket) => bucket.name === "0-2000")?.samples
  )
    throw Error("Inconsistent quality daily totals");
  const codes = new Set<string>();
  let errors = 0;
  for (const error of value.errors) {
    if (
      !object(error) ||
      typeof error.code !== "string" ||
      !error.code ||
      error.code.length > 128 ||
      codes.has(error.code) ||
      !count(error.count) ||
      error.count === 0
    )
      throw Error("Invalid quality error distribution");
    codes.add(error.code);
    errors += error.count;
  }
  if (errors !== row.requests - row.success)
    throw Error("Inconsistent quality error totals");
  return value as unknown as QualityUnitDetail;
}

// This is an address, not an authorization token. Resolve only against the authenticated report.
export function qualityUnitID(row: Pick<QualityRow, "group" | "model">) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([row.group, row.model]),
  );
  return `qu_${btoa(
    Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")}`;
}

export function qualityUnitURL(
  report: Pick<QualityReportData, "from" | "until">,
  row: QualityRow,
) {
  return `/console/quality/${qualityUnitID(row)}?${new URLSearchParams({ from: String(report.from), until: String(report.until) })}`;
}

export function qualityUnitWindow(search: string) {
  const params = new URLSearchParams(search);
  if (!params.has("from") && !params.has("until")) return null;
  const from = Number(params.get("from")),
    until = Number(params.get("until"));
  return params.has("from") &&
    params.has("until") &&
    /^\d+$/.test(params.get("from")!) &&
    /^\d+$/.test(params.get("until")!) &&
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(until) &&
    from >= 0 &&
    until > from &&
    until - from <= 31 * 86400 &&
    until <= 8_640_000_000_000
    ? { from, until }
    : undefined;
}

export function qualitySeconds(milliseconds: number | null) {
  return milliseconds === null
    ? "—"
    : (milliseconds / 1000).toLocaleString("en-US", {
        maximumFractionDigits: 2,
      });
}
