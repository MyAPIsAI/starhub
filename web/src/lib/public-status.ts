import type { PublicStatusMetric, PublicStatusOverview } from "./api/status";

export function validatePublicStatusObservations(view: PublicStatusOverview) {
  const count = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  const metric = (row: PublicStatusMetric) =>
    row &&
    [row.total_requests, row.success_count, row.failed_count].every(count) &&
    row.success_count + row.failed_count === row.total_requests &&
    (row.total_requests === 0
      ? row.success_rate === null
      : typeof row.success_rate === "number" &&
        Number.isFinite(row.success_rate) &&
        Math.abs(row.success_rate - row.success_count / row.total_requests) <
          1e-9) &&
    (row.avg_duration_ms === null || count(row.avg_duration_ms));
  for (const model of view.models) {
    if (
      model.recent_15m === undefined &&
      model.hours === undefined &&
      model.recent.first_content_samples === undefined
    )
      continue;
    if (
      !metric(model.recent) ||
      !model.recent_15m ||
      !metric(model.recent_15m) ||
      !count(model.recent.first_content_samples) ||
      (model.recent.first_content_samples === 0
        ? model.recent.first_content_p95_ms !== null
        : !count(model.recent.first_content_p95_ms) ||
          model.recent.first_content_p95_ms <= 0) ||
      !Array.isArray(model.hours) ||
      model.hours.length < 1 ||
      model.hours.length > 25 ||
      !model.hours.every(
        (hour, index) =>
          metric(hour) &&
          count(hour.from) &&
          count(hour.until) &&
          hour.until > hour.from &&
          hour.until - hour.from <= 3600 &&
          hour.from ===
            (index ? model.hours![index - 1].until : view.window_start),
      ) ||
      model.hours.at(-1)!.until !== view.window_end
    )
      throw Error("Invalid public monitoring observations");
  }
  return view;
}

export function publicStatusPeriodRate(
  days: readonly Pick<PublicStatusMetric, "total_requests" | "success_count">[],
): number | null {
  let total = 0n;
  let successes = 0n;
  for (const day of days) {
    if (
      !Number.isSafeInteger(day.total_requests) ||
      !Number.isSafeInteger(day.success_count) ||
      day.total_requests < 0 ||
      day.success_count < 0 ||
      day.success_count > day.total_requests
    )
      return null;
    total += BigInt(day.total_requests);
    successes += BigInt(day.success_count);
  }
  return total === 0n
    ? null
    : Number((successes * 10000000000n) / total) / 10000000000;
}
