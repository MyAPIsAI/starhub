import { describe, expect, it } from "vitest";
import {
  overviewQualitySummary,
  overviewTotals,
  overviewWindow,
  readOverviewQuality,
  readOverviewReport,
  type OverviewReport,
} from "./console-overview";

const now = Date.parse("2026-12-01T08:00:00Z");
describe("console overview UTC metrics", () => {
  it("covers the current calendar month and the 30-day chart within the report limit", () => {
    for (const date of ["2026-12-01", "2026-12-31", "2028-02-29"]) {
      const range = overviewWindow(Date.parse(`${date}T23:59:59Z`));
      expect(range.until - range.from).toBeLessThanOrEqual(31 * 86400);
      expect(range.from).toBeLessThanOrEqual(range.month);
      expect(range.from).toBeLessThanOrEqual(range.today - 29 * 86400);
    }
  });
  it("keeps calendar-month, today and previous complete days separate with exact money", () => {
    const totals = overviewTotals(
      [
        { value: "2026-11-23", requests: 1, amount_nano: "999999999999999999" },
        { value: "2026-11-24", requests: 1, amount_nano: "1" },
        { value: "2026-11-30", requests: 2, amount_nano: "2" },
        { value: "2026-12-01", requests: 3, amount_nano: "9007199254740993" },
      ],
      now,
      7,
    );
    expect(totals.monthNano).toBe("9007199254740993");
    expect(totals.todayNano).toBe(totals.monthNano);
    expect(totals.todayCalls).toBe(3);
    expect(totals.previousWeekNano).toBe("3");
    expect(totals.chartNano).toBe("9007199254740995");
    expect(totals.chartCalls).toBe(5);
    expect(totals.chart).toHaveLength(7);
    expect(totals.chart[0]).toMatchObject({
      date: "2026-11-25",
      requests: 0,
      amount_nano: "0",
    });
  });
  it("shows genuine empty results as zeros", () => {
    expect(overviewTotals([], now, 30)).toMatchObject({
      monthNano: "0",
      todayNano: "0",
      todayCalls: 0,
      chartCalls: 0,
    });
    expect(overviewTotals([], now, 30).chart).toHaveLength(30);
  });
  it("does not invent quality samples or assess unpublished targets", () => {
    expect(overviewQualitySummary([])).toEqual({
      rate: null,
      units: 0,
      passed: 0,
    });
    expect(
      overviewQualitySummary([
        {
          requests: 100,
          success: 90,
          success_state: "pass",
          duration_state: "below",
        },
        {
          requests: 100,
          success: 100,
          success_state: "pass",
          duration_state: "pass",
        },
        {
          requests: 0,
          success: 0,
          success_state: "insufficient",
          duration_state: "unconfigured",
        },
      ]),
    ).toEqual({ rate: 95, units: 2, passed: 1 });
  });
  it("assesses single published targets and retains known failures", () => {
    const summary = overviewQualitySummary([
      {
        requests: 100,
        success: 100,
        success_state: "pass",
        duration_state: "unconfigured",
      },
      {
        requests: 100,
        success: 100,
        success_state: "unconfigured",
        duration_state: "pass",
      },
      {
        requests: 100,
        success: 90,
        success_state: "below",
        duration_state: "unconfigured",
      },
      {
        requests: 100,
        success: 90,
        success_state: "below",
        duration_state: "insufficient",
      },
      {
        requests: 10,
        success: 10,
        success_state: "pass",
        duration_state: "insufficient",
      },
    ]);
    expect(summary).toMatchObject({ units: 4, passed: 2 });
  });
  it("rejects a report for a different time scope or money representation", () => {
    const range = overviewWindow(now);
    const report: OverviewReport = {
      from: range.from,
      until: range.until,
      timezone: "UTC",
      time_basis: "created_at",
      dimension: "day",
      rows: [],
    };
    expect(readOverviewReport(report, range.from, range.until)).toBe(report);
    for (const invalid of [
      { ...report, timezone: "Asia/Dubai" },
      { ...report, from: 0 },
      {
        ...report,
        rows: [{ value: "2026-12-01", requests: 1, amount_nano: "1.23" }],
      },
      {
        ...report,
        rows: [{ value: "2026-12-02", requests: 1, amount_nano: "1" }],
      },
    ])
      expect(() =>
        readOverviewReport(invalid, range.from, range.until),
      ).toThrow();
  });
  it("rejects duplicate daily totals and invalid quality counters", () => {
    const range = overviewWindow(now);
    const row = { value: "2026-12-01", requests: 1, amount_nano: "1" };
    expect(() =>
      readOverviewReport(
        {
          ...range,
          timezone: "UTC",
          time_basis: "created_at",
          dimension: "day",
          rows: [row, row],
        },
        range.from,
        range.until,
      ),
    ).toThrow();
    expect(() =>
      readOverviewQuality(
        {
          from: range.from,
          until: range.until,
          rows: [
            {
              requests: 1,
              success: 2,
              success_state: "pass",
              duration_state: "pass",
            },
          ],
        },
        range.from,
        range.until,
      ),
    ).toThrow();
  });
});
