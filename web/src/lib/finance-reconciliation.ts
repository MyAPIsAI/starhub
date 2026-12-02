import { exactNano } from "./money";

export type HistoricalBalance = {
  sequence: number;
  available_nano: string;
  reserved_nano: string;
  spent_nano: string;
};
export type FinanceDay = {
  date: string;
  cutoff: number;
  opening: HistoricalBalance | null;
  closing: HistoricalBalance | null;
  available_change_nano: string;
  reserved_change_nano: string;
  spent_change_nano: string;
  entries: number;
};
export type SavedReconciliation = {
  user_id: number;
  report_key: string;
  date: string;
  business_timezone: string;
  business_start: number;
  business_end: number;
  revision: number;
  money_sequence: number;
  state: string;
  accounting_version: number;
  ledger_verified: boolean;
  log_quota_nano_sum: string;
  ledger_spent_nano: string;
  difference_nano: string;
  funding_difference_nano: string;
  funding_credits_nano: string;
  unverifiable_logs: number;
  unverifiable_funding: number;
  created_at: number;
};
export type FinanceHistoryReport = {
  user_id: number;
  from: number;
  until: number;
  read_at: number;
  ledger_available: boolean;
  current_ledger_verified: boolean;
  chronology_verified: boolean;
  current_sequence: number;
  days: FinanceDay[];
  reconciliations: SavedReconciliation[];
};

export function financeWindow(endDate: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  const end = Date.parse(`${endDate}T00:00:00Z`) / 1000;
  if (
    !Number.isSafeInteger(end) ||
    end < 13 * 86400 ||
    new Date(end * 1000).toISOString().slice(0, 10) !== endDate ||
    end > Math.floor(Date.now() / 86400000) * 86400
  )
    return null;
  return { from: end - 13 * 86400, until: end + 86400 };
}

export function readFinanceHistoryReport(
  raw: unknown,
  owner: number,
  from: number,
  until: number,
): FinanceHistoryReport {
  const data = raw as FinanceHistoryReport;
  const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
  const timestamp = (v: unknown) => count(v) && Number(v) <= 253402300799;
  const balance = (value: HistoricalBalance | null) =>
    value === null ||
    (value &&
      count(value.sequence) &&
      [value.available_nano, value.reserved_nano, value.spent_nano].every(
        (v) => BigInt(exactNano(v)) >= 0n,
      ));
  if (
    !data ||
    data.user_id !== owner ||
    data.from !== from ||
    data.until !== until ||
    !timestamp(data.read_at) ||
    !count(data.current_sequence) ||
    [
      data.ledger_available,
      data.current_ledger_verified,
      data.chronology_verified,
    ].some((v) => typeof v !== "boolean") ||
    !Array.isArray(data.days) ||
    data.days.length !== (until - from) / 86400 ||
    !Array.isArray(data.reconciliations) ||
    data.reconciliations.length > 100000
  )
    throw Error("Finance history scope was not confirmed");
  data.days.forEach((day, index) => {
    const start = from + index * 86400;
    if (
      !day ||
      day.date !== new Date(start * 1000).toISOString().slice(0, 10) ||
      !timestamp(day.cutoff) ||
      day.cutoff > Math.min(start + 86400, data.read_at + 1) ||
      day.cutoff < start ||
      !count(day.entries) ||
      !balance(day.opening) ||
      !balance(day.closing)
    )
      throw Error("Invalid daily balance");
    [
      day.available_change_nano,
      day.reserved_change_nano,
      day.spent_change_nano,
    ].forEach(exactNano);
  });
  data.reconciliations.forEach((row) => {
    if (
      !row ||
      row.user_id !== owner ||
      [
        row.revision,
        row.money_sequence,
        row.accounting_version,
        row.unverifiable_logs,
        row.unverifiable_funding,
      ].some((v) => !count(v)) ||
      [row.business_start, row.business_end, row.created_at].some(
        (v) => !timestamp(v),
      ) ||
      [row.report_key, row.date, row.business_timezone, row.state].some(
        (v) => typeof v !== "string",
      ) ||
      typeof row.ledger_verified !== "boolean"
    )
      throw Error("Invalid reconciliation record");
    [
      row.log_quota_nano_sum,
      row.ledger_spent_nano,
      row.difference_nano,
      row.funding_difference_nano,
      row.funding_credits_nano,
    ].forEach(exactNano);
  });
  return data;
}

export type ReconciliationState =
  "matched" | "difference" | "incomplete" | "unknown";
export function savedReconciliationState(
  record: SavedReconciliation,
): ReconciliationState {
  if (!record.ledger_verified || record.accounting_version < 3)
    return "unknown";
  if (
    BigInt(record.difference_nano) !== 0n ||
    BigInt(record.funding_difference_nano) !== 0n ||
    record.state === "difference"
  )
    return "difference";
  if (
    record.unverifiable_logs ||
    record.unverifiable_funding ||
    record.state === "incomplete"
  )
    return "incomplete";
  return record.state === "matched" ? "matched" : "unknown";
}
export function dayReconciliation(
  data: FinanceHistoryReport,
  day: FinanceDay,
): { state: ReconciliationState; record?: SavedReconciliation } {
  const start = Date.parse(`${day.date}T00:00:00Z`) / 1000;
  // Saved admission calendars cannot be joined to posting dates by date text alone.
  const revisions = new Map<string, SavedReconciliation>();
  data.reconciliations
    .filter(
      (row) =>
        row.business_start === start &&
        row.business_end === start + 86400 &&
        row.report_key,
    )
    .forEach((row) => {
      const previous = revisions.get(row.report_key);
      if (!previous || row.revision > previous.revision)
        revisions.set(row.report_key, row);
    });
  const record = revisions.size === 1 ? [...revisions.values()][0] : undefined;
  if (
    !record ||
    !data.ledger_available ||
    !data.current_ledger_verified ||
    !data.chronology_verified ||
    !record.ledger_verified ||
    record.accounting_version < 3 ||
    record.money_sequence > data.current_sequence
  )
    return { state: "unknown", record };
  return { state: savedReconciliationState(record), record };
}
