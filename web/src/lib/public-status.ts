import type { PublicStatusMetric } from "./api/status";

export function publicStatusPeriodRate(
  days: readonly PublicStatusMetric[],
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
