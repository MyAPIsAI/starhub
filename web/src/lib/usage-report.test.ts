import { describe, expect, it } from "vitest";
import {
  readUsageReport,
  usageDetails,
  usageShare,
  usageTimeline,
  usageValue,
  validUsageWindow,
  type UsageReportData,
} from "./usage-report";

const row = {
  value: "2026-11-29",
  requests: 3,
  success: 1,
  failed: 1,
  cancelled: 1,
  input_tokens: "9007199254740993",
  output_tokens: "2",
  amount_nano: "2001",
  unfunded_nano: "1",
};
const from = Date.parse("2026-11-29T01:00:00Z") / 1000;
const until = Date.parse("2026-12-01T00:00:00Z") / 1000;
const report: UsageReportData = {
  from,
  until,
  timezone: "UTC",
  time_basis: "created_at",
  dimension: "day",
  rows: [row],
  total: { ...row, value: "" },
};

describe("usage dashboard data boundaries", () => {
  it("rejects reports for another window, dimension or accounting basis", () => {
    expect(readUsageReport(report, from, until, "day")).toBe(report);
    for (const replacement of [
      { from: from - 1 },
      { until: until + 1 },
      { dimension: "model" },
      { timezone: "UTC+4" },
      { time_basis: "started_at" },
    ])
      expect(() =>
        readUsageReport(
          { ...report, ...replacement } as UsageReportData,
          from,
          until,
          "day",
        ),
      ).toThrow();
  });
  it("rejects unsafe counts, invalid exact values, and duplicate groups", () => {
    for (const replacement of [
      { requests: Number.MAX_SAFE_INTEGER + 1 },
      { amount_nano: "1.5" },
      { input_tokens: "-1" },
      { success: 4 },
    ])
      expect(() =>
        readUsageReport(
          { ...report, rows: [{ ...row, ...replacement }] },
          from,
          until,
          "day",
        ),
      ).toThrow();
    expect(() =>
      readUsageReport({ ...report, rows: [row, row] }, from, until, "day"),
    ).toThrow();
  });
  it("retains large integer token totals and ratios without floating point sums", () => {
    expect(usageValue(row, "tokens")).toBe(9007199254740995n);
    expect(usageShare("3002399751580331", "9007199254740993")).toBe(33.33);
    expect(usageShare("0", "0")).toBe(0);
  });
  it("limits custom ranges to the backend supported interval", () => {
    expect(validUsageWindow(from, from + 31 * 86400)).toBe(true);
    for (const end of [from, from + 31 * 86400 + 1, NaN, Infinity])
      expect(validUsageWindow(from, end)).toBe(false);
  });
  it("zero fills only a successfully loaded time series and preserves exact values", () => {
    const points = usageTimeline(report.rows, from, until, "day", "tokens");
    expect(points.map((point) => [point.date, point.exact])).toEqual([
      ["2026-11-29", "9007199254740995"],
      ["2026-11-30", "0"],
    ]);
  });
  it("retains all filters and explicit ownership when opening logs", () => {
    const search = new URLSearchParams({
      from: String(from),
      until: String(until),
      group: "historical",
      vendor: "unknown-vendor",
      status: "failed",
      token_id: "5",
      query: "trace",
      dimension: "model",
      page: "4",
    });
    const result = new URL(usageDetails(search)!, "http://localhost")
      .searchParams;
    for (const key of [
      "from",
      "until",
      "group",
      "vendor",
      "status",
      "token_id",
      "query",
    ])
      expect(result.get(key)).toBe(search.get(key));
    expect(result.get("scope")).toBe("mine");
    expect(result.has("dimension")).toBe(false);
    expect(result.has("page")).toBe(false);
  });
  it("uses exact historical model and group filters including missing values", () => {
    const search = new URLSearchParams({
      from: String(from),
      until: String(until),
      model: "gpt",
      group: "current",
    });
    const model = new URL(
      usageDetails(search, "model", "gpt-4.1")!,
      "http://localhost",
    ).searchParams;
    expect(model.get("actual_model")).toBe("gpt-4.1");
    expect(model.has("model")).toBe(false);
    const group = new URL(
      usageDetails(search, "group", "")!,
      "http://localhost",
    ).searchParams;
    expect(group.get("exact_group")).toBe("");
    expect(group.has("group")).toBe(false);
    expect(usageDetails(search, "vendor", "")).toBeNull();
  });
  it("intersects day and hour drilldowns with the original partial window", () => {
    const search = new URLSearchParams({
      from: String(from),
      until: String(until),
    });
    const day = new URL(
      usageDetails(search, "day", "2026-11-29")!,
      "http://localhost",
    ).searchParams;
    expect(day.get("from")).toBe(String(from));
    expect(Number(day.get("until"))).toBe(from + 23 * 3600);
    const hour = new URL(
      usageDetails(search, "hour", "2026-11-29T01:00:00Z")!,
      "http://localhost",
    ).searchParams;
    expect(Number(hour.get("until"))).toBe(from + 3600);
  });
});
