import { describe, expect, it } from "vitest";
import {
  overviewKeyTrend,
  overviewLocalClock,
  readOverviewKeyReport,
} from "./console-overview";
import { formatConsoleMoney } from "./money";

describe("console alignment data", () => {
  it("uses the display zone across midnight without changing report windows", () => {
    const now = Date.parse("2026-12-18T17:30:00Z");
    expect(overviewLocalClock(now, "Asia/Shanghai")).toEqual({
      date: "2026-12-19",
      hour: 1,
    });
    expect(overviewLocalClock(now, "UTC")).toEqual({
      date: "2026-12-18",
      hour: 17,
    });
  });
  it("keeps exact money in grouped and overflow key series", () => {
    const report = {
      from: 0,
      until: 86400,
      timezone: "UTC",
      time_basis: "created_at",
      dimension: "day_token",
      rows: Array.from({ length: 7 }, (_, i) => ({
        value: `1970-01-01/${i}`,
        requests: i + 1,
        amount_nano: "9007199254740993",
      })),
    };
    readOverviewKeyReport(report, 0, 86400);
    const result = overviewKeyTrend(report, "cost");
    expect(result.series).toHaveLength(6);
    expect(result.points[0].exact5).toBe("18014398509481986");
    expect(
      Object.entries(result.points[0])
        .filter(([key]) => key.startsWith("exact"))
        .reduce((sum, [, value]) => sum + BigInt(value), 0n),
    ).toBe(7n * 9007199254740993n);
    expect(() =>
      readOverviewKeyReport(
        { ...report, rows: [...report.rows, report.rows[0]] },
        0,
        86400,
      ),
    ).toThrow();
  });
  it("shows useful summary precision and never rounds a tiny nonzero amount to zero", () => {
    expect(formatConsoleMoney("99753208200")).toBe("$99.7532");
    expect(formatConsoleMoney("100000000000")).toBe("$100.00");
    expect(formatConsoleMoney("1")).toBe("<$0.0001");
  });
});
