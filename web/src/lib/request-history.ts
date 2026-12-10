import type { PreviewRequest } from "./product-preview";
import {
  addCalendarDays,
  calendarDate,
  calendarDayStart,
  calendarRange,
  displayTimeZone,
  formatConsoleInstant,
} from "./console-time";

export type RequestTimeRange = "today" | "7d" | "30d" | "custom" | "all";
export type RequestHistoryStatus = "all" | "success" | "failed" | "cancelled";

export function requestDisplayTimeZone(
  _params: URLSearchParams,
  regionTimeZone = "UTC",
): string {
  return displayTimeZone(regionTimeZone);
}

export function formatRequestTimestamp(
  value: string | number,
  language: string,
  timeZone: string,
) {
  return formatConsoleInstant(value, language, timeZone);
}
export type RequestHistoryFilters = {
  range: RequestTimeRange;
  start: string;
  end: string;
  query: string;
  status: RequestHistoryStatus;
};
export type RequestRangeError =
  "missing_dates" | "invalid_date" | "reversed_dates";
export function explicitRequestBounds(
  params: URLSearchParams,
): { from: number; until: number; error?: RequestRangeError } | null {
  if (!params.has("from") && !params.has("until")) return null;
  const from = Number(params.get("from")),
    until = Number(params.get("until"));
  if (
    !params.get("from") ||
    !params.get("until") ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(until) ||
    from < 0 ||
    until <= from ||
    until > 253402300799
  )
    return { from: 0, until: 0, error: "invalid_date" };
  return { from: from * 1000, until: until * 1000 };
}
/** Compatibility helper for explicitly Dubai-based demo and legacy data. */
export function dubaiDate(value: number | string | Date = Date.now()): string {
  return calendarDate(value, "Asia/Dubai");
}
export function requestTimeBounds(
  filters: Pick<RequestHistoryFilters, "range" | "start" | "end">,
  now: number = Date.now(),
  timeZone = "Asia/Dubai",
): { from: number; until: number; error?: RequestRangeError } {
  if (filters.range === "all") return { from: -Infinity, until: Infinity };
  if (filters.range === "custom") {
    if (!filters.start || !filters.end)
      return { from: 0, until: 0, error: "missing_dates" };
    if (
      calendarDayStart(filters.start, timeZone) === null ||
      calendarDayStart(filters.end, timeZone) === null
    )
      return { from: 0, until: 0, error: "invalid_date" };
    if (filters.start > filters.end)
      return { from: 0, until: 0, error: "reversed_dates" };
    return (
      calendarRange(filters.start, filters.end, timeZone) ?? {
        from: 0,
        until: 0,
        error: "invalid_date",
      }
    );
  }
  const today = calendarDate(now, timeZone);
  const days = filters.range === "today" ? 1 : filters.range === "30d" ? 30 : 7;
  return (
    calendarRange(addCalendarDays(today, -(days - 1)), today, timeZone) ?? {
      from: 0,
      until: 0,
      error: "invalid_date",
    }
  );
}
export function filterRequestHistory(
  rows: PreviewRequest[],
  filters: RequestHistoryFilters,
  now = Date.now(),
  timeZone = "Asia/Dubai",
) {
  const bounds = requestTimeBounds(filters, now, timeZone);
  const query = filters.query.trim().toLocaleLowerCase();
  if (bounds.error) return { rows: [], error: bounds.error };
  return {
    rows: rows
      .filter((row) => {
        const timestamp = Date.parse(row.time);
        return (
          Number.isFinite(timestamp) &&
          timestamp >= bounds.from &&
          timestamp < bounds.until &&
          (filters.status === "all" ||
            (row.outcome ?? row.status) === filters.status) &&
          [
            row.trace_id,
            row.requested_model,
            row.actual_model,
            row.model,
            row.error_code,
          ]
            .join(" ")
            .toLocaleLowerCase()
            .includes(query)
        );
      })
      .sort((a, b) => Date.parse(b.time) - Date.parse(a.time)),
    error: undefined,
  };
}
