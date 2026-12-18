import { exactNano } from "./money";
import { calendarDate, displayTimeZone } from "./console-time";
import {
  qualityRowState,
  qualityStates,
  type QualityState,
} from "./quality-report";

export interface OverviewDay {
  value: string;
  requests: number;
  amount_nano: string;
}
export interface OverviewReport {
  from: number;
  until: number;
  timezone: string;
  time_basis: string;
  dimension: string;
  rows: OverviewDay[];
}
export interface OverviewQualityRow {
  requests: number;
  success: number;
  success_state: QualityState;
  duration_state: QualityState;
}
export interface OverviewQuality {
  from: number;
  until: number;
  rows: OverviewQualityRow[];
}

export function overviewWindow(now: number) {
  const today = Math.floor(now / 86400000) * 86400;
  const date = new Date(today * 1000);
  const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  return {
    today,
    month,
    from: Math.min(month, today - 29 * 86400),
    until: today + 86400,
  };
}

export function readOverviewReport(
  data: OverviewReport,
  from: number,
  until: number,
  dimension: "day" | "model" = "day",
) {
  if (
    !data ||
    data.from !== from ||
    data.until !== until ||
    data.timezone !== "UTC" ||
    data.time_basis !== "created_at" ||
    data.dimension !== dimension ||
    !Array.isArray(data.rows)
  )
    throw Error("Invalid overview usage scope");
  const seen = new Set<string>();
  for (const row of data.rows) {
    const timestamp = Date.parse(`${row.value}T00:00:00Z`) / 1000;
    if (
      typeof row.value !== "string" ||
      (dimension === "day" &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(row.value) ||
          !Number.isFinite(timestamp) ||
          timestamp < from ||
          timestamp >= until ||
          new Date(timestamp * 1000).toISOString().slice(0, 10) !==
            row.value)) ||
      seen.has(row.value) ||
      !Number.isSafeInteger(row.requests) ||
      row.requests < 0 ||
      BigInt(exactNano(row.amount_nano)) < 0n
    )
      throw Error("Invalid overview daily usage");
    seen.add(row.value);
  }
  return data;
}

export function readOverviewQuality(
  data: OverviewQuality,
  from: number,
  until: number,
) {
  if (
    !data ||
    data.from !== from ||
    data.until !== until ||
    !Array.isArray(data.rows) ||
    !data.rows.every(
      (row) =>
        row &&
        qualityStates.includes(row.success_state) &&
        qualityStates.includes(row.duration_state) &&
        Number.isSafeInteger(row.requests) &&
        row.requests >= 0 &&
        Number.isSafeInteger(row.success) &&
        row.success >= 0 &&
        row.success <= row.requests,
    )
  )
    throw Error("Invalid overview quality scope");
  return data;
}

export function overviewTotals(rows: OverviewDay[], now: number, days: number) {
  const { today, month } = overviewWindow(now);
  const date = (stamp: number) =>
    new Date(stamp * 1000).toISOString().slice(0, 10);
  const todayDate = date(today);
  const monthDate = date(month);
  const map = new Map(rows.map((row) => [row.value, row]));
  const sum = (items: OverviewDay[]) =>
    items
      .reduce((total, row) => total + BigInt(row.amount_nano), 0n)
      .toString();
  const chart = Array.from({ length: days }, (_, index) => {
    const key = date(today - (days - index - 1) * 86400);
    const row = map.get(key);
    return {
      date: key,
      requests: row?.requests ?? 0,
      amount_nano: row?.amount_nano ?? "0",
      cost: Number(row?.amount_nano ?? "0") / 1e9,
    };
  });
  return {
    monthNano: sum(
      rows.filter((row) => row.value >= monthDate && row.value <= todayDate),
    ),
    todayCalls: map.get(todayDate)?.requests ?? 0,
    todayNano: map.get(todayDate)?.amount_nano ?? "0",
    previousWeekNano: sum(
      rows.filter(
        (row) => row.value >= date(today - 7 * 86400) && row.value < todayDate,
      ),
    ),
    chart,
    chartNano: sum(chart.map((row) => ({ ...row, value: row.date }))),
    chartCalls: chart.reduce((total, row) => total + row.requests, 0),
  };
}

export function overviewQualitySummary(rows: OverviewQualityRow[]) {
  const requests = rows.reduce((total, row) => total + row.requests, 0);
  const successes = rows.reduce((total, row) => total + row.success, 0);
  const units = rows.filter((row) =>
    ["pass", "below"].includes(qualityRowState(row)),
  );
  return {
    rate: requests > 0 ? (successes / requests) * 100 : null,
    units: units.length,
    passed: units.filter((row) => qualityRowState(row) === "pass").length,
  };
}

export function overviewLocalClock(now: number, zone: string) {
  return {
    date: calendarDate(now, zone),
    hour: Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: displayTimeZone(zone),
        hour: "2-digit",
        hourCycle: "h23",
      }).format(now),
    ),
  };
}

export function readOverviewKeyReport(
  data: OverviewReport,
  from: number,
  until: number,
) {
  if (
    !data ||
    data.from !== from ||
    data.until !== until ||
    data.dimension !== "day_token" ||
    data.timezone !== "UTC" ||
    data.time_basis !== "created_at" ||
    !Array.isArray(data.rows)
  )
    throw Error("Invalid key trend scope");
  const seen = new Set<string>();
  for (const row of data.rows) {
    const match = /^(\d{4}-\d{2}-\d{2})\/(\d+)$/.exec(row.value);
    const at = match ? Date.parse(match[1] + "T00:00:00Z") / 1000 : NaN;
    if (
      !match ||
      !Number.isFinite(at) ||
      at < from ||
      at >= until ||
      new Date(at * 1000).toISOString().slice(0, 10) !== match[1] ||
      seen.has(row.value) ||
      !Number.isSafeInteger(row.requests) ||
      row.requests < 0 ||
      BigInt(exactNano(row.amount_nano)) < 0n
    )
      throw Error("Invalid key trend row");
    seen.add(row.value);
  }
  return data;
}

export function overviewKeyTrend(
  report: OverviewReport,
  metric: "cost" | "requests",
) {
  const totals = new Map<string, bigint>();
  for (const row of report.rows) {
    const id = row.value.split("/")[1];
    totals.set(
      id,
      (totals.get(id) ?? 0n) +
        (metric === "cost" ? BigInt(row.amount_nano) : BigInt(row.requests)),
    );
  }
  const ids = [...totals.keys()].sort((a, b) =>
    totals.get(a)! > totals.get(b)!
      ? -1
      : totals.get(a)! < totals.get(b)!
        ? 1
        : a.localeCompare(b),
  );
  const series = ids.slice(0, 5);
  if (ids.length > 5) series.push("other");
  const points = new Map<string, Record<string, string | number>>();
  for (let at = report.from; at < report.until; at += 86400) {
    const date = new Date(at * 1000).toISOString().slice(0, 10);
    points.set(date, {
      date,
      ...Object.fromEntries(
        series.flatMap((_, index) => [
          ["series" + index, 0],
          ["exact" + index, "0"],
        ]),
      ),
    });
  }
  for (const row of report.rows) {
    const [date, id] = row.value.split("/");
    const index = Math.min(
      series.indexOf(id) < 0 ? 5 : series.indexOf(id),
      series.length - 1,
    );
    const point = points.get(date)!;
    const exact =
      BigInt(point["exact" + index]) +
      (metric === "cost" ? BigInt(row.amount_nano) : BigInt(row.requests));
    point["exact" + index] = exact.toString();
    point["series" + index] = Number(exact) / (metric === "cost" ? 1e9 : 1);
  }
  return { series, points: [...points.values()] };
}
