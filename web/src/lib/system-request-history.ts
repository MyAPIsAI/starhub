import type { PreviewRequest } from "./product-preview";
import { calendarDate } from "./console-time";
import { requestLogQuery } from "./request-log-query";
export const requestColumns = [11, 8.5, 9, 9, 9, 9, 7.5, 8, 10, 5.5, 6, 7.5];
export function requestDraft(
  params: URLSearchParams,
  zone: string,
  now = Date.now(),
) {
  const { bounds, status } = requestLogQuery(params, zone, 20, now);
  return {
    query: params.get("query") ?? "",
    status,
    stage: params.get("failure_stage") ?? "",
    start:
      params.get("start") ??
      (!bounds.error && Number.isFinite(bounds.from)
        ? calendarDate(bounds.from, zone)
        : ""),
    end:
      params.get("end") ??
      (!bounds.error && Number.isFinite(bounds.until)
        ? calendarDate(bounds.until - 1, zone)
        : ""),
  };
}
export function requestShortTime(value: string, zone: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const p = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${p("month")}/${p("day")} ${p("hour")}:${p("minute")}:${p("second")}`;
}
export function requestPercent(
  numerator: unknown,
  denominator: unknown,
): string {
  if (
    typeof numerator !== "number" ||
    typeof denominator !== "number" ||
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    denominator <= 0 ||
    numerator < 0 ||
    numerator > denominator
  )
    return "—";
  const hundredths =
    (BigInt(numerator) * 10000n + BigInt(denominator) / 2n) /
    BigInt(denominator);
  return `${hundredths / 100n}${
    hundredths % 100n
      ? `.${String(hundredths % 100n)
          .padStart(2, "0")
          .replace(/0+$/, "")}`
      : ""
  }%`;
}
export function requestSpeed(row: PreviewRequest): string | undefined {
  if (
    !["stream", "streaming"].includes(row.request_mode ?? "") ||
    row.duration_measured === false ||
    !Number.isFinite(row.ttft_ms) ||
    row.ttft_ms < 0 ||
    !Number.isFinite(row.duration_ms) ||
    row.duration_ms <= row.ttft_ms ||
    !Number.isSafeInteger(row.output_tokens) ||
    row.output_tokens <= 1
  )
    return undefined;
  return (
    ((row.output_tokens - 1) * 1000) /
    (row.duration_ms - row.ttft_ms)
  ).toFixed(1);
}
export function requestCache(
  row: PreviewRequest,
): { read: number; write: number } | undefined {
  if (!row.token_billing) return undefined;
  return {
    read: row.token_billing
      .filter((fact) => fact.kind === "read")
      .reduce((sum, fact) => sum + fact.tokens, 0),
    write: row.token_billing
      .filter((fact) => ["write", "5m", "1h"].includes(fact.kind))
      .reduce((sum, fact) => sum + fact.tokens, 0),
  };
}
