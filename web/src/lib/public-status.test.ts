import { describe, expect, it } from "vitest";
import {
  publicStatusPeriodRate,
  validatePublicStatusObservations,
} from "./public-status";
import type { PublicStatusOverview } from "./api/status";

const day = (total_requests: number, success_count: number) => ({
  total_requests,
  success_count,
  failed_count: total_requests - success_count,
  success_rate: total_requests ? success_count / total_requests : null,
  avg_duration_ms: null,
});
describe("public status period rates", () => {
  it("requires contiguous hourly evidence and measured streaming percentiles", () => {
    const observed = {
      ...day(1, 1),
      first_content_samples: 1,
      first_content_p95_ms: 25,
    };
    const view: PublicStatusOverview = {
      generated_at: 3599,
      window_start: 0,
      window_end: 3600,
      window_15m_start: 2700,
      history_start: "1970-01-01",
      timezone: "UTC",
      state: "operational",
      models: [
        {
          id: "fixture",
          vendor: "fixture",
          vendor_display: "Fixture",
          available: true,
          state: "operational",
          recent: observed,
          recent_15m: day(1, 1),
          history: day(1, 1),
          days: [],
          hours: [{ from: 0, until: 3600, ...day(1, 1) }],
        },
      ],
    };
    expect(validatePublicStatusObservations(view)).toBe(view);
    for (const invalid of [
      { ...view.models[0], recent: { ...observed, first_content_samples: 0 } },
      { ...view.models[0], hours: [{ from: 1, until: 3600, ...day(1, 1) }] },
      { ...view.models[0], recent_15m: day(0, 1) },
    ])
      expect(() =>
        validatePublicStatusObservations({ ...view, models: [invalid] }),
      ).toThrow();
  });
  it("weights by requests instead of averaging daily percentages", () => {
    expect(publicStatusPeriodRate([day(1, 0), day(99, 99)])).toBe(0.99);
  });
  it("keeps absent samples distinct from failed requests", () => {
    expect(publicStatusPeriodRate([])).toBeNull();
    expect(publicStatusPeriodRate([day(0, 0)])).toBeNull();
    expect(publicStatusPeriodRate([day(10, 0)])).toBe(0);
  });
  it("accumulates safe daily counters beyond the number integer limit", () => {
    expect(
      publicStatusPeriodRate([
        day(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
        day(1, 1),
      ]),
    ).toBe(1);
  });
  it.each([
    [NaN, 0],
    [1.5, 1],
    [-1, 0],
    [1, 2],
    [Number.MAX_SAFE_INTEGER + 1, 0],
  ])(
    "rejects counters that cannot be aggregated safely: %s %s",
    (total, successes) => {
      expect(publicStatusPeriodRate([day(total, successes)])).toBeNull();
    },
  );
});
