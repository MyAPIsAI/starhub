import { describe, expect, it } from "vitest";
import {
  qualityBucketNames,
  qualityCsv,
  qualityLogURL,
  qualityRowState,
  readQualityReport,
  summarizeQualityRows,
  type QualityRow,
} from "../src/lib/quality-report";
const row = (changes: Partial<QualityRow> = {}): QualityRow => ({
  group: "retained",
  model: "actual",
  requests: 20,
  success: 19,
  cancelled: 1,
  retry_success: 2,
  historical: 3,
  rejected: 4,
  duration_samples: 19,
  duration_p95_ms: 900,
  target: {
    revision: 1,
    updated_at: 1,
    targets: { success_rate_ppm: 990000, p95_latency_ms: 1000 },
  },
  success_state: "below",
  duration_state: "insufficient",
  buckets: qualityBucketNames.map((name, index) => ({
    name,
    samples: index === 0 ? 19 : 0,
    p95_ms: index === 0 ? 150 : null,
  })),
  ...changes,
});
const report = (rows = [row()]) => ({
  from: 1,
  until: 200,
  minimum_samples: 20,
  rows,
});
describe("observed quality report", () => {
  it("retains actual scopes, targets, unknown coverage and bucket boundaries", () => {
    const parsed = readQualityReport(report(), 1, 200);
    expect(parsed.rows[0].historical).toBe(3);
    expect(parsed.rows[0].buckets.map((bucket) => bucket.name)).toEqual(
      qualityBucketNames,
    );
    expect(readQualityReport(report([]), 1, 200).rows).toEqual([]);
  });
  it.each([
    report([row(), row()]),
    report([row({ success: 21 })]),
    report([row({ cancelled: 2 })]),
    report([row({ retry_success: 20 })]),
    report([row({ duration_p95_ms: null })]),
    report([row({ target: null })]),
    report([row({ success_state: "pass" })]),
    report([
      row({
        buckets: [
          row().buckets[0],
          row().buckets[0],
          ...row().buckets.slice(2),
        ],
      }),
    ]),
    { ...report(), from: 2 },
    { ...report(), minimum_samples: 0 },
  ])("rejects inconsistent or unconfirmed responses %#", (data) => {
    expect(() => readQualityReport(data, 1, 200)).toThrow();
  });
  it("weights success rates and does not classify unpublished or insufficient units as passes", () => {
    const unconfigured = row({
      model: "unconfigured",
      target: null,
      success_state: "unconfigured",
      duration_state: "unconfigured",
    });
    const insufficient = row({
      model: "insufficient",
      success_state: "insufficient",
      duration_state: "insufficient",
    });
    const passed = row({
      model: "passed",
      requests: 80,
      success: 80,
      cancelled: 0,
      success_state: "pass",
      duration_state: "pass",
    });
    const summary = summarizeQualityRows([
      row(),
      passed,
      unconfigured,
      insufficient,
    ]);
    expect(summary.rate).toBe(137 / 140);
    expect(summary.pass).toBe(1);
    expect(summary.below).toBe(1);
    expect(summary.unassessed).toBe(2);
    expect(qualityRowState(row())).toBe("below");
    expect(summarizeQualityRows([]).rate).toBeNull();
  });
  it("preserves exact empty group, actual model and mine scope in log links", () => {
    const url = new URL(
      qualityLogURL(report(), row({ group: "", model: "a/b & 模型" })),
      "http://fixture",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      from: "1",
      until: "200",
      actual_model: "a/b & 模型",
      exact_group: "",
      scope: "mine",
      range: "all",
    });
  });
  it("exports only supplied filtered units with timing semantics and safe CSV cells", () => {
    const csv = qualityCsv(report(), [row({ model: '=SUM(1,2)"\nnext' })]);
    expect(csv).toContain("until_exclusive_utc");
    expect(csv).toContain("first_content_unknown_p95_ms");
    expect(csv).toContain('"\'=SUM(1,2)""\nnext"');
    expect(csv).toContain(
      '"990000","1","below","900","19","1000","insufficient"',
    );
  });
});
