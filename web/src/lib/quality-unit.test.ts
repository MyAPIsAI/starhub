import { describe, expect, it } from "vitest";
import {
  qualityCsv,
  readQualityReport,
  type QualityRow,
} from "./quality-report";
import {
  qualityUnitID,
  qualityUnitURL,
  qualityUnitWindow,
  type QualityUnitDetail,
} from "./quality-unit";

const details = (): QualityUnitDetail => ({
  schema: "quality_unit_detail_v1",
  buckets: [
    { name: "0-2000", samples: 2, p95_ms: 200 },
    { name: "2001-32000", samples: 0, p95_ms: null },
    { name: "32001+", samples: 0, p95_ms: null },
    { name: "unknown", samples: 0, p95_ms: null },
  ],
  days: [
    {
      date: "2026-12-28",
      requests: 3,
      success: 2,
      short_samples: 2,
      short_p95_ms: 200,
    },
  ],
  errors: [{ code: "cancelled", count: 1 }],
});
const row = (
  detail: QualityUnitDetail | undefined = details(),
): QualityRow => ({
  group: "组 / &",
  model: "模型-1",
  requests: 3,
  success: 2,
  cancelled: 1,
  retry_success: 0,
  historical: 0,
  rejected: 0,
  duration_samples: 0,
  duration_p95_ms: null,
  target: null,
  success_state: "unconfigured",
  duration_state: "unconfigured",
  buckets: [
    { name: "0-1024", samples: 1, p95_ms: 100 },
    { name: "1025-8192", samples: 1, p95_ms: 200 },
    { name: "8193-32768", samples: 0, p95_ms: null },
    { name: "32769+", samples: 0, p95_ms: null },
    { name: "unknown", samples: 0, p95_ms: null },
  ],
  detail,
});
const from = Date.parse("2026-12-28T00:00:00Z") / 1000;
const until = from + 86400;
const report = (unit = row()) => ({
  from,
  until,
  minimum_samples: 20,
  rows: [unit],
});

describe("quality unit detail integrity and addresses", () => {
  it("exports presentation buckets separately from legacy bucket boundaries", () => {
    const csv = qualityCsv(report(), [row()]);
    expect(csv).toContain('"first_content_0-1024_p95_ms"');
    expect(csv).toContain('"ttft_0-2000_p95_ms"');
    expect(csv).toContain('"quality_unit_detail_v1","2","200"');
  });
  it("accepts server detail and retains compatibility with summaries without detail", () => {
    expect(
      readQualityReport(report(), from, until).rows[0].detail?.days[0].success,
    ).toBe(2);
    const old = row();
    delete old.detail;
    expect(
      readQualityReport(report(old), from, until).rows[0].detail,
    ).toBeUndefined();
  });
  it.each([
    (detail: QualityUnitDetail) => {
      detail.days[0].date = "2026-12-29";
    },
    (detail: QualityUnitDetail) => {
      detail.days[0].requests = 4;
    },
    (detail: QualityUnitDetail) => {
      detail.days[0].short_samples = 1;
    },
    (detail: QualityUnitDetail) => {
      detail.days[0].short_p95_ms = null;
    },
    (detail: QualityUnitDetail) => {
      detail.days.push({ ...detail.days[0] });
    },
    (detail: QualityUnitDetail) => {
      detail.buckets[0].samples = 1;
    },
    (detail: QualityUnitDetail) => {
      detail.buckets[1].name = "0-2000";
    },
    (detail: QualityUnitDetail) => {
      detail.errors[0].count = 2;
    },
    (detail: QualityUnitDetail) => {
      detail.errors.push({ ...detail.errors[0] });
    },
  ])(
    "rejects contradictory, duplicate and cross-window detail %#",
    (change) => {
      const detail = details();
      change(detail);
      expect(() =>
        readQualityReport(report(row(detail)), from, until),
      ).toThrow();
    },
  );
  it("keeps exact Unicode group/model identity in URL-safe addresses without selecting a foreign unit", () => {
    const unit = row(),
      url = new URL(qualityUnitURL(report(), unit), "http://fixture");
    expect(url.pathname).toBe(`/console/quality/${qualityUnitID(unit)}`);
    expect(url.pathname).toMatch(/^\/console\/quality\/qu_[A-Za-z0-9_-]+$/);
    expect(qualityUnitID({ ...unit, group: "组 / & " })).not.toBe(
      qualityUnitID(unit),
    );
    expect(qualityUnitID({ ...unit, model: "模型-2" })).not.toBe(
      qualityUnitID(unit),
    );
    expect(qualityUnitWindow(url.search)).toEqual({ from, until });
  });
  it("rejects malformed, partial and oversized address windows", () => {
    expect(qualityUnitWindow("")).toBeNull();
    for (const search of [
      "?from=1",
      "?until=2",
      "?from=&until=2",
      "?from=-1&until=2",
      "?from=1&until=1",
      "?from=1&until=2678402",
      "?from=1e3&until=1001",
    ])
      expect(qualityUnitWindow(search)).toBeUndefined();
  });
});
