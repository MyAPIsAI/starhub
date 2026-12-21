import { describe, it, expect } from "vitest";
import { addCalendarDays } from "./console-time";
import {
  parseModelQuality,
  qualityBand,
  qualityDates,
  qualityLogsURL,
  qualityRate,
  recentQualityHours,
  type ModelQualityDay,
} from "./model-quality";

function fixture(): ModelQualityDay {
  const start = Date.parse("2026-12-06T00:00:00Z") / 1000;
  const empty = {
    total_requests: 0,
    success_count: 0,
    failed_count: 0,
    success_rate: null,
  };
  return {
    quality_hours_v1: true,
    model: "vendor/model,variant",
    group: "max",
    date: "2026-12-06",
    timezone: "UTC",
    first_date: "2026-09-23",
    last_date: "2026-12-21",
    generated_at: Date.parse("2026-12-21T12:30:00Z") / 1000,
    overall: { ...empty },
    hours: Array.from({ length: 24 }, (_, i) => ({
      ...empty,
      from: start + i * 3600,
      until: start + (i + 1) * 3600,
      completed: true,
    })),
  };
}
const parse = (value: unknown) =>
  parseModelQuality(value, "vendor/model,variant", "max", "2026-12-06");
describe("model/group hourly quality evidence", () => {
  it("keeps empty complete hours unknown and exposes bounded UTC dates", () => {
    const v = parse(fixture());
    expect(v.hours.map(qualityBand)).toEqual(Array(24).fill("unknown"));
    expect(qualityDates(v)).toHaveLength(90);
    expect(qualityDates(v).at(-1)).toBe(v.first_date);
    expect(qualityRate(v.overall.success_rate)).toBe("—");
  });
  it.each([
    [1000, 999, "good"],
    [1001, 999, "fair"],
    [100, 99, "fair"],
    [101, 99, "poor"],
    [1, 0, "poor"],
    [0, 0, "unknown"],
  ] as const)(
    "classifies %i requests / %i successes using exact boundaries",
    (total, success, band) => {
      const h = fixture().hours[0];
      Object.assign(h, {
        total_requests: total,
        success_count: success,
        failed_count: total - success,
        success_rate: total ? success / total : null,
      });
      expect(qualityBand(h)).toBe(band);
      h.completed = false;
      expect(qualityBand(h)).toBe("future");
    },
  );
  it.each([
    { group: "default" },
    { model: "another" },
    { date: "2026-12-07" },
    { timezone: "Asia/Shanghai" },
    { quality_hours_v1: false },
  ])("rejects an ignored or stale scope %o", (change) => {
    expect(() => parse({ ...fixture(), ...change })).toThrow();
  });
  it("rejects hour gaps, inconsistent totals and non-finite or unsafe counts", () => {
    for (const mutate of [
      (v: ModelQualityDay) => {
        v.hours[0].until += 1;
      },
      (v: ModelQualityDay) => {
        v.hours.pop();
      },
      (v: ModelQualityDay) => {
        v.overall.total_requests = 1;
        v.overall.failed_count = 1;
        v.overall.success_rate = 0;
      },
      (v: ModelQualityDay) => {
        v.hours[1].success_rate = 1;
      },
      (v: ModelQualityDay) => {
        v.hours[1].total_requests = Number.MAX_SAFE_INTEGER + 1;
      },
    ]) {
      const v = fixture();
      mutate(v);
      expect(() => parse(v)).toThrow();
    }
  });
  it("leaves current/future hours blank and rejects premature samples", () => {
    const v = fixture(),
      start = Date.parse("2026-12-21T00:00:00Z") / 1000;
    v.date = v.last_date;
    for (const [i, h] of v.hours.entries()) {
      h.from = start + i * 3600;
      h.until = h.from + 3600;
      h.completed = i < 12;
    }
    expect(
      parseModelQuality(v, v.model, v.group, v.date).hours.filter(
        (h) => qualityBand(h) === "future",
      ),
    ).toHaveLength(12);
    Object.assign(v.hours[12], {
      total_requests: 1,
      success_count: 1,
      success_rate: 1,
    });
    expect(() => parseModelQuality(v, v.model, v.group, v.date)).toThrow();
  });
  it("opens the exact completed UTC hour and keeps model/group identifiers literal", () => {
    const times = recentQualityHours(Date.parse("2026-12-21T00:30:00Z"));
    expect(times.at(-1)).toBe(Date.parse("2026-12-20T23:00:00Z") / 1000);
    expect(new Set(times).size).toBe(12);
    const v = fixture(),
      h = v.hours[23],
      url = new URL(
        qualityLogsURL(v.model, v.group, h),
        "https://fixture.invalid",
      );
    expect(url.searchParams.get("scope")).toBe("mine");
    expect(url.pathname).toBe("/console/usage/logs");
    expect(url.searchParams.get("range")).toBe("all");
    expect(url.searchParams.get("actual_model")).toBe(v.model);
    expect(url.searchParams.get("exact_group")).toBe(v.group);
    expect(url.searchParams.get("until")).toBe(
      String(Date.parse(`${addCalendarDays(v.date, 1)}T00:00:00Z`) / 1000),
    );
  });
});
