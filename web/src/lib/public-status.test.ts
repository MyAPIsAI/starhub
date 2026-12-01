import { describe, expect, it } from "vitest";
import { publicStatusPeriodRate } from "./public-status";

const day = (total_requests: number, success_count: number) => ({
  total_requests,
  success_count,
  failed_count: total_requests - success_count,
  success_rate: total_requests ? success_count / total_requests : null,
  avg_duration_ms: null,
});
describe("public status period rates", () => {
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
