import { describe, expect, it } from "vitest";
import {
  businessBreakdown,
  businessTimeline,
  readBusinessReport,
  type BusinessReportData,
} from "./business-report";

const row = { value: "", amount_nano: "9007199254740993" };
const report: BusinessReportData = {
  from: 86400,
  until: 259200,
  active_accounts: 2,
  new_accounts: 1,
  consuming_accounts: 1,
  verified_paying_accounts: null,
  verified_payments_available: false,
  collected_nano: row.amount_nano,
  recharge_nano: "18014398509481993",
  recharging_accounts: 2,
  rankings: [],
  usage: {
    requests: 3,
    success: 1,
    failed: 1,
    cancelled: 1,
    trend: [{ day: "1970-01-02", group: "", amount_nano: row.amount_nano }],
    groups: [row],
    vendors: [row],
    call_types: [row],
    models: [row],
  },
};

describe("business dashboard", () => {
  it("preserves exact amounts above the safe integer range and fills empty days", () => {
    expect(readBusinessReport(report, 86400, 259200)).toBe(report);
    const timeline = businessTimeline(report);
    expect(timeline.series[0].value).toBe("");
    expect(timeline.points.map((p) => [p.day, p.exact])).toEqual([
      ["1970-01-02", [row.amount_nano]],
      ["1970-01-03", ["0"]],
    ]);
  });
  it("groups all remaining dimensions without dropping money or colliding with unknown", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({
      value: i === 0 ? "" : `group${i}`,
      amount_nano: String(100 - i),
    }));
    const breakdown = businessBreakdown(rows);
    expect(breakdown).toHaveLength(6);
    expect(breakdown[0]).toEqual({ value: "", amount_nano: "100", other: 0 });
    expect(breakdown[5]).toEqual({ value: "", amount_nano: "189", other: 2 });
    const timeline = businessTimeline({
      ...report,
      usage: {
        ...report.usage,
        groups: rows,
        trend: rows.map((r) => ({
          day: "1970-01-02",
          group: r.value,
          amount_nano: r.amount_nano,
        })),
      },
    });
    expect(timeline.points[0].exact).toEqual([
      "100",
      "99",
      "98",
      "97",
      "96",
      "189",
    ]);
    expect(rows).toHaveLength(7);
  });
  it("rejects stale scope, inconsistent sums, invalid counts and unsafe money", () => {
    for (const change of [
      { from: 0 },
      { collected_nano: "1" },
      { recharge_nano: "-1" },
      { recharge_nano: 9007199254740993 as unknown as string },
      { recharging_accounts: -1 },
      { recharging_accounts: 1.5 },
      { recharge_nano: undefined },
      { usage: { ...report.usage, requests: -1 } },
      { usage: { ...report.usage, groups: [{ ...row, amount_nano: "1.2" }] } },
      {
        usage: {
          ...report.usage,
          trend: [
            { day: "1970-01-04", group: "", amount_nano: row.amount_nano },
          ],
        },
      },
    ])
      expect(() =>
        readBusinessReport({ ...report, ...change }, 86400, 259200),
      ).toThrow();
  });
  it("accepts true zero activity without manufacturing a success rate or payment data", () => {
    const empty = {
      ...report,
      collected_nano: "0",
      active_accounts: 0,
      consuming_accounts: 0,
      recharge_nano: "0",
      recharging_accounts: 0,
      usage: {
        requests: 0,
        success: 0,
        failed: 0,
        cancelled: 0,
        trend: [],
        groups: [],
        vendors: [],
        call_types: [],
        models: [],
      },
    };
    expect(
      readBusinessReport(empty, 86400, 259200).verified_paying_accounts,
    ).toBeNull();
    expect(
      businessTimeline(empty).points.every((p) => p.exact.length === 0),
    ).toBe(true);
  });
  it("keeps missing recharge metrics unknown when connected to an older server", () => {
    const legacy = { ...report };
    delete legacy.recharge_nano;
    delete legacy.recharging_accounts;
    expect(
      readBusinessReport(legacy, 86400, 259200).recharge_nano,
    ).toBeUndefined();
  });
});
