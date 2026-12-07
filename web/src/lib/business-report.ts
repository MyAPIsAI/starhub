import { validUsageWindow, usageShare } from "./usage-report";

export interface BusinessAmount {
  value: string;
  amount_nano: string;
}
export interface BusinessReportData {
  from: number;
  until: number;
  active_accounts: number;
  new_accounts: number;
  consuming_accounts: number;
  verified_paying_accounts: number | null;
  verified_payments_available: boolean;
  collected_nano: string;
  recharge_nano?: string;
  recharging_accounts?: number;
  rankings: { user_id: number; username: string; amount_nano: string }[];
  usage: {
    requests: number;
    success: number;
    failed: number;
    cancelled: number;
    trend: { day: string; group: string; amount_nano: string }[];
    groups: BusinessAmount[];
    vendors: BusinessAmount[];
    call_types: BusinessAmount[];
    models: BusinessAmount[];
  };
}

export function readBusinessReport(
  data: BusinessReportData,
  from: number,
  until: number,
) {
  const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
  const money = (v: unknown) => typeof v === "string" && /^\d{1,64}$/.test(v);
  if (
    !data ||
    !validUsageWindow(from, until) ||
    data.from !== from ||
    data.until !== until ||
    ![data.active_accounts, data.new_accounts, data.consuming_accounts].every(
      count,
    ) ||
    typeof data.verified_payments_available !== "boolean" ||
    !(
      data.verified_paying_accounts === null ||
      count(data.verified_paying_accounts)
    ) ||
    !money(data.collected_nano) ||
    ((data.recharge_nano !== undefined ||
      data.recharging_accounts !== undefined) &&
      (!money(data.recharge_nano) || !count(data.recharging_accounts))) ||
    !data.usage ||
    ![
      data.usage.requests,
      data.usage.success,
      data.usage.failed,
      data.usage.cancelled,
    ].every(count) ||
    data.usage.success + data.usage.failed + data.usage.cancelled >
      data.usage.requests ||
    !Array.isArray(data.rankings) ||
    data.rankings.some(
      (r) =>
        !count(r.user_id) ||
        typeof r.username !== "string" ||
        !money(r.amount_nano),
    ) ||
    !Array.isArray(data.usage.trend) ||
    data.usage.trend.some(
      (r) =>
        typeof r.group !== "string" ||
        !money(r.amount_nano) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.day) ||
        !Number.isFinite(Date.parse(r.day)) ||
        Date.parse(r.day) / 1000 < Math.floor(from / 86400) * 86400 ||
        Date.parse(r.day) / 1000 >= until,
    ) ||
    [
      data.usage.groups,
      data.usage.vendors,
      data.usage.call_types,
      data.usage.models,
    ].some(
      (rows) =>
        !Array.isArray(rows) ||
        rows.some(
          (r) => typeof r.value !== "string" || !money(r.amount_nano),
        ) ||
        new Set(rows.map((r) => r.value)).size !== rows.length ||
        rows.reduce((sum, r) => sum + BigInt(r.amount_nano), 0n) !==
          BigInt(data.collected_nano),
    ) ||
    data.usage.trend.reduce((sum, r) => sum + BigInt(r.amount_nano), 0n) !==
      BigInt(data.collected_nano)
  )
    throw Error("Invalid business report scope or values");
  return data;
}

// Keep all totals exact while limiting the number of visible series and rows.
export function businessBreakdown(rows: BusinessAmount[], limit = 5) {
  const sorted = [...rows].sort((a, b) => {
    const delta = BigInt(b.amount_nano) - BigInt(a.amount_nano);
    return delta === 0n ? a.value.localeCompare(b.value) : delta > 0n ? 1 : -1;
  });
  const visible = sorted.slice(0, limit).map((row) => ({ ...row, other: 0 }));
  if (sorted.length > limit)
    visible.push({
      value: "",
      other: sorted.length - limit,
      amount_nano: sorted
        .slice(limit)
        .reduce((sum, row) => sum + BigInt(row.amount_nano), 0n)
        .toString(),
    });
  return visible;
}

export function businessTimeline(data: BusinessReportData) {
  const series = businessBreakdown(data.usage.groups);
  const direct = new Map(
    series.filter((s) => !s.other).map((s, i) => [s.value, i]),
  );
  const days = new Map<string, bigint[]>();
  for (const row of data.usage.trend) {
    const amounts = days.get(row.day) ?? series.map(() => 0n);
    const index = direct.get(row.group) ?? series.findIndex((s) => s.other > 0);
    if (index >= 0) amounts[index] += BigInt(row.amount_nano);
    days.set(row.day, amounts);
  }
  const points = [];
  for (
    let time = Math.floor(data.from / 86400) * 86400;
    time < data.until;
    time += 86400
  ) {
    const day = new Date(time * 1000).toISOString().slice(0, 10);
    const exact = (days.get(day) ?? series.map(() => 0n)).map((v) =>
      v.toString(),
    );
    points.push({
      day,
      exact,
      ...Object.fromEntries(
        exact.map((v, i) => [`series${i}`, Number(v) / 1e9]),
      ),
    });
  }
  return { series, points };
}

export { usageShare as businessShare };
