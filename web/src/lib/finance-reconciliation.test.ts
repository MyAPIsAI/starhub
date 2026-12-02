import { describe, expect, it } from "vitest";
import {
  financeWindow,
  readFinanceHistoryReport,
  dayReconciliation,
  type FinanceHistoryReport,
  type SavedReconciliation,
} from "./finance-reconciliation";

const end = Date.UTC(2026, 10, 30) / 1000;
const from = end - 13 * 86400,
  until = end + 86400;
const report = (): FinanceHistoryReport => ({
  user_id: 2,
  from,
  until,
  read_at: until + 1,
  ledger_available: true,
  current_ledger_verified: true,
  chronology_verified: true,
  current_sequence: 20,
  days: Array.from({ length: 14 }, (_, i) => ({
    date: new Date((from + i * 86400) * 1000).toISOString().slice(0, 10),
    cutoff: from + (i + 1) * 86400,
    opening: null,
    closing: {
      sequence: 1,
      available_nano: "9007199254740993",
      reserved_nano: "0",
      spent_nano: "1",
    },
    available_change_nano: "-1",
    reserved_change_nano: "0",
    spent_change_nano: "1",
    entries: 1,
  })),
  reconciliations: [],
});
const record = (
  extra: Partial<SavedReconciliation> = {},
): SavedReconciliation => ({
  user_id: 2,
  report_key: "utc-fixture",
  date: "2026-11-30",
  business_timezone: "UTC",
  business_start: end,
  business_end: until,
  revision: 1,
  money_sequence: 2,
  state: "matched",
  accounting_version: 3,
  ledger_verified: true,
  log_quota_nano_sum: "1",
  ledger_spent_nano: "1",
  difference_nano: "0",
  funding_difference_nano: "0",
  funding_credits_nano: "0",
  unverifiable_logs: 0,
  unverifiable_funding: 0,
  created_at: until,
  ...extra,
});

describe("financial reconciliation projection", () => {
  it("uses fourteen inclusive UTC dates without accepting rollover or future days", () => {
    expect(financeWindow("2026-11-30")).toEqual({ from, until });
    for (const value of [
      "2026-02-30",
      "1969-12-31",
      "1970-01-13",
      "9999-12-31",
      "bad",
    ])
      expect(financeWindow(value)).toBeNull();
  });
  it("keeps amounts beyond the floating-point integer range exact", () => {
    const data = report();
    expect(
      readFinanceHistoryReport(data, 2, from, until).days[0].closing!
        .available_nano,
    ).toBe("9007199254740993");
    expect(readFinanceHistoryReport(data, 2, from, until)).toBe(data);
  });
  it("rejects foreign accounts, stale scopes, missing dates and malformed monetary data", () => {
    for (const change of [
      { user_id: 3 },
      { from: from + 86400 },
      { read_at: Number.MAX_SAFE_INTEGER },
      { days: [] },
      { days: [...report().days].reverse() },
      { reconciliations: [record({ user_id: 3 })] },
      {
        days: report().days.map((day, i) =>
          i === 0 ? { ...day, spent_change_nano: "1.5" } : day,
        ),
      },
      {
        days: report().days.map((day, i) =>
          i === 0 ? { ...day, cutoff: until + 50000 } : day,
        ),
      },
    ])
      expect(() =>
        readFinanceHistoryReport({ ...report(), ...change }, 2, from, until),
      ).toThrow();
  });
  it("does not convert missing or different admission calendars into matches", () => {
    const data = report(),
      day = data.days[13];
    expect(dayReconciliation(data, day).state).toBe("unknown");
    data.reconciliations = [
      record({
        business_timezone: "Asia/Dubai",
        business_start: end - 14400,
        business_end: until - 14400,
      }),
    ];
    expect(dayReconciliation(data, day)).toEqual({
      state: "unknown",
      record: undefined,
    });
  });
  it("requires verified evidence and detects one-nano funding or usage differences", () => {
    const data = report(),
      day = data.days[13];
    for (const [extra, state] of [
      [{}, "matched"],
      [{ difference_nano: "1" }, "difference"],
      [{ funding_difference_nano: "-1" }, "difference"],
      [{ unverifiable_logs: 1 }, "incomplete"],
      [{ unverifiable_funding: 1 }, "incomplete"],
      [{ accounting_version: 2 }, "unknown"],
      [{ ledger_verified: false }, "unknown"],
      [{ money_sequence: 21 }, "unknown"],
    ] as const) {
      data.reconciliations = [record(extra)];
      expect(dayReconciliation(data, day).state).toBe(state);
    }
    data.current_ledger_verified = false;
    data.reconciliations = [record()];
    expect(dayReconciliation(data, day).state).toBe("unknown");
  });
  it("uses the newest saved revision and refuses ambiguous parallel report keys", () => {
    const data = report(),
      day = data.days[13];
    data.reconciliations = [
      record({ revision: 1, difference_nano: "1" }),
      record({ revision: 2 }),
    ];
    expect(dayReconciliation(data, day).state).toBe("matched");
    expect(dayReconciliation(data, day).record?.revision).toBe(2);
    data.reconciliations.push(record({ report_key: "another-report" }));
    expect(dayReconciliation(data, day).state).toBe("unknown");
  });
});
