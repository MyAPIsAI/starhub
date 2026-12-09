import { describe, expect, it } from "vitest";
import {
  keyRecentUsage,
  recentUsageHeights,
} from "../src/lib/key-recent-usage";
import type { TokenUsageDetails } from "../src/lib/api/token-usage";

const usage = (
  values: {
    date: string;
    requests: number;
    quota: number;
    quota_nano?: string;
  }[],
) => ({ trend: values }) as TokenUsageDetails;

describe("recent key usage", () => {
  it("sums only the final seven server calendar days without changing their order", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-11-${String(i + 1).padStart(2, "0")}`,
      requests: i + 1,
      quota: i + 1,
    }));
    const result = keyRecentUsage(usage(rows));
    expect(result.days.map((day) => day.date)).toEqual(
      rows.slice(-7).map((day) => day.date),
    );
    expect(result.totalRequests).toBe("189");
    expect(result.totalNano).toBe("378000");
  });
  it("uses exact nano amounts and does not include unfunded usage", () => {
    const result = keyRecentUsage(
      usage([
        {
          date: "2026-11-29",
          requests: 2,
          quota: 999,
          quota_nano: "900719925474099301",
        },
        { date: "2026-11-30", requests: 3, quota: 999, quota_nano: "7" },
      ]),
    );
    expect(result.totalNano).toBe("900719925474099308");
    expect(result.totalRequests).toBe("5");
    expect(recentUsageHeights(result.days.map((day) => day.nano))).toEqual([
      100, 5,
    ]);
  });
  it("keeps zero days empty and scales both metrics without unsafe number conversion", () => {
    expect(recentUsageHeights([0n, 0n, 0n])).toEqual([0, 0, 0]);
    expect(recentUsageHeights([0n, 10n ** 50n, 5n * 10n ** 49n])).toEqual([
      0, 100, 50,
    ]);
    expect(
      keyRecentUsage(usage([{ date: "2026-11-30", requests: 0, quota: 0 }]))
        .totalNano,
    ).toBe("0");
  });
});
