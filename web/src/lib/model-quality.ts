import { addCalendarDays, calendarDateMillis } from "./console-time";

export interface ModelQualityMetric {
  total_requests: number;
  success_count: number;
  failed_count: number;
  success_rate: number | null;
}
export interface ModelQualityHour extends ModelQualityMetric {
  from: number;
  until: number;
  completed: boolean;
}
export interface ModelQualityDay {
  quality_hours_v1: true;
  model: string;
  group: string;
  date: string;
  timezone: "UTC";
  first_date: string;
  last_date: string;
  generated_at: number;
  hours: ModelQualityHour[];
  overall: ModelQualityMetric;
}
export type QualityBand = "good" | "fair" | "poor" | "unknown" | "future";

export function qualityBand(hour: ModelQualityHour): QualityBand {
  if (!hour.completed) return "future";
  if (!hour.total_requests || hour.success_rate === null) return "unknown";
  const total = BigInt(hour.total_requests),
    success = BigInt(hour.success_count);
  return success * 1000n >= total * 999n
    ? "good"
    : success * 100n >= total * 99n
      ? "fair"
      : "poor";
}
export function qualityRate(value: number | null | undefined) {
  return value == null ? "—" : `${(value * 100).toFixed(2)}%`;
}
export function qualityHour(at: number) {
  return new Date(at * 1000).toISOString().slice(11, 16);
}
export function recentQualityHours(now = Date.now()) {
  const end = Math.floor(now / 3600000) * 3600;
  return Array.from({ length: 12 }, (_, i) => end - (12 - i) * 3600);
}
export function qualityDates(
  view: Pick<ModelQualityDay, "first_date" | "last_date">,
) {
  const days: string[] = [];
  for (
    let date = view.last_date;
    date >= view.first_date && days.length < 90;
    date = addCalendarDays(date, -1)
  )
    days.push(date);
  return days;
}
export function qualityLogsURL(
  model: string,
  group: string,
  hour: ModelQualityHour,
) {
  return `/console/usage/logs?${new URLSearchParams({ scope: "mine", range: "all", from: String(hour.from), until: String(hour.until), actual_model: model, exact_group: group })}`;
}

// Reject stale scopes, ignored date parameters and malformed or invented hours.
export function parseModelQuality(
  value: unknown,
  model: string,
  group: string,
  date: string,
): ModelQualityDay {
  const v = value as ModelQualityDay;
  const count = (n: unknown): n is number =>
    Number.isSafeInteger(n) && (n as number) >= 0;
  const metric = (m: ModelQualityMetric) =>
    m &&
    [m.total_requests, m.success_count, m.failed_count].every(count) &&
    m.success_count + m.failed_count === m.total_requests &&
    (m.total_requests === 0
      ? m.success_rate === null
      : typeof m.success_rate === "number" &&
        Number.isFinite(m.success_rate) &&
        Math.abs(m.success_rate - m.success_count / m.total_requests) < 1e-9);
  const start = calendarDateMillis(date) / 1000;
  if (
    !v ||
    v.quality_hours_v1 !== true ||
    v.model !== model ||
    v.group !== group ||
    v.date !== date ||
    v.timezone !== "UTC" ||
    !count(v.generated_at) ||
    !Number.isFinite(start) ||
    !Number.isFinite(calendarDateMillis(v.last_date)) ||
    v.last_date !==
      new Date(v.generated_at * 1000).toISOString().slice(0, 10) ||
    v.first_date !== addCalendarDays(v.last_date, -89) ||
    date < v.first_date ||
    date > v.last_date ||
    !Array.isArray(v.hours) ||
    v.hours.length !== 24 ||
    !metric(v.overall)
  )
    throw Error("Invalid model quality scope");
  let total = 0n,
    success = 0n;
  for (const [i, h] of v.hours.entries()) {
    if (
      !h ||
      h.from !== start + i * 3600 ||
      h.until !== h.from + 3600 ||
      h.completed !== h.until <= v.generated_at ||
      !metric(h) ||
      (!h.completed && h.total_requests !== 0)
    )
      throw Error("Invalid model quality hours");
    total += BigInt(h.total_requests);
    success += BigInt(h.success_count);
  }
  if (
    total !== BigInt(v.overall.total_requests) ||
    success !== BigInt(v.overall.success_count)
  )
    throw Error("Inconsistent model quality totals");
  return v;
}
