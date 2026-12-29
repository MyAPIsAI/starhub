import { readServiceLevel, type ServiceLevel } from "./service-level";
import {
  qualityDetailBucketNames,
  readQualityUnitDetail,
  type QualityUnitDetail,
} from "./quality-unit";
export const qualityStates = [
  "pass",
  "below",
  "insufficient",
  "unconfigured",
] as const;
export type QualityState = (typeof qualityStates)[number];
export const qualityBucketNames = [
  "0-1024",
  "1025-8192",
  "8193-32768",
  "32769+",
  "unknown",
] as const;
export interface QualityRow {
  group: string;
  model: string;
  requests: number;
  success: number;
  cancelled: number;
  retry_success: number;
  historical: number;
  rejected: number;
  duration_samples: number;
  duration_p95_ms: number | null;
  target: ServiceLevel | null;
  success_state: QualityState;
  duration_state: QualityState;
  buckets: { name: string; samples: number; p95_ms: number | null }[];
  detail?: QualityUnitDetail;
}
export interface QualityReportData {
  from: number;
  until: number;
  minimum_samples: number;
  rows: QualityRow[];
}
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const count = (v: unknown): v is number => integer(v) && v <= 100000;
const timing = (v: unknown, samples: number) =>
  samples === 0 ? v === null : integer(v) && v > 0;
export function readQualityReport(
  value: unknown,
  from: number,
  until: number,
): QualityReportData {
  if (
    !object(value) ||
    value.from !== from ||
    value.until !== until ||
    value.minimum_samples !== 20 ||
    !Array.isArray(value.rows)
  )
    throw Error("Invalid quality report window");
  const keys = new Set<string>();
  let observed = 0;
  for (const row of value.rows) {
    if (
      !object(row) ||
      typeof row.group !== "string" ||
      typeof row.model !== "string" ||
      ![
        "requests",
        "success",
        "cancelled",
        "retry_success",
        "historical",
        "rejected",
        "duration_samples",
      ].every((key) => count(row[key])) ||
      !qualityStates.includes(row.success_state as QualityState) ||
      !qualityStates.includes(row.duration_state as QualityState) ||
      !Array.isArray(row.buckets) ||
      row.buckets.length !== qualityBucketNames.length
    )
      throw Error("Invalid quality report row");
    const parsed = row as unknown as QualityRow,
      key = JSON.stringify([parsed.group, parsed.model]);
    if (
      keys.has(key) ||
      parsed.success + parsed.cancelled > parsed.requests ||
      parsed.retry_success > parsed.success ||
      parsed.duration_samples > parsed.success ||
      !timing(parsed.duration_p95_ms, parsed.duration_samples)
    )
      throw Error("Inconsistent quality counts");
    keys.add(key);
    if (parsed.target !== null && !readServiceLevel(parsed.target))
      throw Error("Invalid published quality target");
    const successTarget = parsed.target?.targets?.success_rate_ppm;
    const durationTarget = parsed.target?.targets?.p95_latency_ms;
    const successState =
      successTarget == null
        ? "unconfigured"
        : parsed.requests < value.minimum_samples
          ? "insufficient"
          : parsed.success * 1000000 < successTarget * parsed.requests
            ? "below"
            : "pass";
    const durationState =
      durationTarget == null
        ? "unconfigured"
        : parsed.duration_samples < value.minimum_samples
          ? "insufficient"
          : parsed.duration_p95_ms! > durationTarget
            ? "below"
            : "pass";
    if (
      parsed.success_state !== successState ||
      parsed.duration_state !== durationState
    )
      throw Error("Inconsistent quality target states");
    const bucketKeys = new Set<string>();
    let samples = 0;
    for (const bucket of parsed.buckets) {
      if (
        !object(bucket) ||
        !qualityBucketNames.includes(
          bucket.name as (typeof qualityBucketNames)[number],
        ) ||
        bucketKeys.has(bucket.name) ||
        !count(bucket.samples) ||
        !timing(bucket.p95_ms, bucket.samples)
      )
        throw Error("Invalid first-content bucket");
      bucketKeys.add(bucket.name);
      samples += bucket.samples;
    }
    if (samples > parsed.success)
      throw Error("Inconsistent first-content samples");
    if (parsed.detail !== undefined)
      readQualityUnitDetail(parsed.detail, parsed, from, until);
    observed += parsed.requests + parsed.historical + parsed.rejected;
    if (observed > 100000)
      throw Error("Quality report exceeds its record limit");
  }
  return value as unknown as QualityReportData;
}
export function qualityRowState(
  row: Pick<QualityRow, "success_state" | "duration_state">,
): QualityState {
  const states = [row.success_state, row.duration_state];
  if (states.includes("below")) return "below";
  if (states.includes("insufficient")) return "insufficient";
  return states.includes("pass") ? "pass" : "unconfigured";
}
export function summarizeQualityRows(rows: QualityRow[]) {
  const requests = rows.reduce((sum, row) => sum + row.requests, 0),
    success = rows.reduce((sum, row) => sum + row.success, 0);
  return {
    requests,
    success,
    rate: requests ? success / requests : null,
    retries: rows.reduce((sum, row) => sum + row.retry_success, 0),
    pass: rows.filter((row) => qualityRowState(row) === "pass").length,
    below: rows.filter((row) => qualityRowState(row) === "below").length,
    unassessed: rows.filter((row) =>
      ["insufficient", "unconfigured"].includes(qualityRowState(row)),
    ).length,
  };
}
export function qualityLogURL(
  report: Pick<QualityReportData, "from" | "until">,
  row: QualityRow,
) {
  return `/console/usage/logs?${new URLSearchParams({ from: String(report.from), until: String(report.until), actual_model: row.model, exact_group: row.group, scope: "mine", range: "all" })}`;
}
export function qualityCsv(report: QualityReportData, rows: QualityRow[]) {
  const headers = [
    "from_utc",
    "until_exclusive_utc",
    "group",
    "actual_model",
    "observed_attempted",
    "success",
    "cancelled",
    "retry_success",
    "historical_unknown",
    "unsent",
    "success_target_ppm",
    "target_revision",
    "success_state",
    "duration_p95_ms",
    "duration_samples",
    "duration_target_ms",
    "duration_state",
    ...qualityBucketNames.flatMap((name) => [
      `first_content_${name}_samples`,
      `first_content_${name}_p95_ms`,
    ]),
    "detail_schema",
    ...qualityDetailBucketNames.flatMap((name) => [
      `ttft_${name}_samples`,
      `ttft_${name}_p95_ms`,
    ]),
  ];
  const cells: unknown[][] = [
    headers,
    ...rows.map((row) => [
      new Date(report.from * 1000).toISOString(),
      new Date(report.until * 1000).toISOString(),
      row.group,
      row.model,
      row.requests,
      row.success,
      row.cancelled,
      row.retry_success,
      row.historical,
      row.rejected,
      row.target?.targets?.success_rate_ppm,
      row.target?.revision,
      row.success_state,
      row.duration_p95_ms,
      row.duration_samples,
      row.target?.targets?.p95_latency_ms,
      row.duration_state,
      ...qualityBucketNames.flatMap((name) => {
        const bucket = row.buckets.find((bucket) => bucket.name === name);
        return [bucket?.samples, bucket?.p95_ms];
      }),
      row.detail?.schema,
      ...qualityDetailBucketNames.flatMap((name) => {
        const bucket = row.detail?.buckets.find(
          (bucket) => bucket.name === name,
        );
        return [bucket?.samples, bucket?.p95_ms];
      }),
    ]),
  ];
  return (
    "\uFEFF" +
    cells
      .map((row) =>
        row
          .map((value) => {
            const raw = String(value ?? ""),
              safe =
                /^[\s\u0000-\u001f\u007f-\u009f]*[=+\-@]/u.test(raw) ||
                /^[\t\r\n]/.test(raw)
                  ? `'${raw}`
                  : raw;
            return `"${safe.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n")
  );
}
