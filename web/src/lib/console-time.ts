export type Instant = string | number | Date | null | undefined;
export const FALLBACK_TIME_ZONE = "UTC";
const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();
const dayStarts = new Map<string, number>();

function formatter(
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
) {
  let value = formatters.get(key);
  if (!value) {
    value = new Intl.DateTimeFormat(locale, options);
    if (formatters.size >= 128) formatters.clear();
    formatters.set(key, value);
  }
  return value;
}

export function validTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 100) return false;
  try {
    formatter(`validate:${value}`, "en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function displayTimeZone(value: unknown): string {
  return validTimeZone(value) ? value : FALLBACK_TIME_ZONE;
}

export function calendarDateMillis(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.getTime()
    : NaN;
}

// Numbers are milliseconds. Unix-second API fields must use unixSecondsDate.
export function instantDate(value: Instant): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    const match =
      /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.exec(
        value,
      );
    if (
      !match ||
      !Number.isFinite(calendarDateMillis(match[1])) ||
      Number(match[2]) > 23 ||
      Number(match[3]) > 59 ||
      Number(match[4] ?? 0) > 59
    )
      return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function unixSecondsDate(value: number | null | undefined): Date | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? instantDate(value * 1000)
    : null;
}

function zonedParts(date: Date, zone: string) {
  const parts = formatter(`parts:${zone}`, "en-US-u-ca-iso8601-nu-latn", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${read("year").padStart(4, "0")}-${read("month")}-${read("day")}`,
    time: `${read("hour")}:${read("minute")}:${read("second")}`,
  };
}

export function calendarDate(value: Instant, zone: string): string {
  const date = instantDate(value);
  return date ? zonedParts(date, displayTimeZone(zone)).date : "";
}

export function addCalendarDays(day: string, amount: number): string {
  const value = calendarDateMillis(day);
  if (!Number.isFinite(value) || !Number.isSafeInteger(amount)) return "";
  return new Date(value + amount * DAY_MS).toISOString().slice(0, 10);
}

// Search for the start of the local date, including midnight DST transitions.
// A skipped calendar date has no start and is rejected rather than normalized.
export function calendarDayStart(day: string, timeZone: string): number | null {
  const value = calendarDateMillis(day);
  if (!Number.isFinite(value)) return null;
  const zone = displayTimeZone(timeZone),
    key = `${zone}:${day}`;
  const cached = dayStarts.get(key);
  if (cached !== undefined) return cached;
  let low = value - 36 * 3600_000,
    high = value + 36 * 3600_000;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (calendarDate(middle, zone) < day) low = middle + 1;
    else high = middle;
  }
  if (calendarDate(low, zone) !== day) return null;
  if (dayStarts.size >= 512) dayStarts.clear();
  dayStarts.set(key, low);
  return low;
}

export function calendarRange(
  from: string,
  through: string,
  zone: string,
): { from: number; until: number } | null {
  if (from > through) return null;
  const start = calendarDayStart(from, zone),
    end = calendarDayStart(addCalendarDays(through, 1), zone);
  return start !== null && end !== null && end > start
    ? { from: start, until: end }
    : null;
}

export function offsetLabel(value: Instant, timeZone: string): string {
  const date = instantDate(value);
  if (!date) return "";
  const zone = displayTimeZone(timeZone);
  const name =
    formatter(`offset:${zone}`, "en", {
      timeZone: zone,
      timeZoneName: "longOffset",
      hour: "2-digit",
    })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  return name.replace(/^GMT/, "UTC");
}

export function zonedISOString(value: Instant, zone: string): string {
  const date = instantDate(value);
  if (!date) return "";
  const parts = zonedParts(date, displayTimeZone(zone));
  return `${parts.date}T${parts.time}.${String(date.getUTCMilliseconds()).padStart(3, "0")}${offsetLabel(date, zone).replace("UTC", "") || "Z"}`;
}

export function formatConsoleInstant(
  value: Instant,
  language: string,
  timeZone: string,
  precision: "second" | "minute" | "date" = "second",
): string {
  const date = instantDate(value);
  if (!date) return "—";
  const zone = displayTimeZone(timeZone);
  const locale = language.startsWith("zh")
    ? "zh-CN"
    : language.startsWith("ar")
      ? "ar-AE"
      : language.startsWith("ko")
        ? "ko-KR"
        : "en-GB";
  const formatted = formatter(
    `display:${locale}:${zone}:${precision}`,
    locale,
    {
      timeZone: zone,
      calendar: "gregory",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...(precision === "date"
        ? {}
        : {
            hour: "2-digit",
            minute: "2-digit",
            ...(precision === "second" ? { second: "2-digit" } : {}),
            hourCycle: "h23" as const,
          }),
    },
  ).format(date);
  // Numeric dates are isolated LTR in the UI; locale bidi marks can reorder them.
  return `${formatted.replace(/[\u061c\u200e\u200f]/g, "")} ${offsetLabel(date, zone)}`;
}
