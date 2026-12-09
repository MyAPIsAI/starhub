import { quotaMoneyNano } from "./money";
import type { TokenUsageDetails } from "./api/token-usage";

export function keyRecentUsage(usage: TokenUsageDetails) {
  const days = usage.trend.slice(-7).map((day) => ({
    date: day.date,
    requests: day.requests,
    nano: BigInt(quotaMoneyNano(day.quota_nano, day.quota)),
  }));
  return {
    days,
    totalNano: days.reduce((total, day) => total + day.nano, 0n).toString(),
    totalRequests: days
      .reduce((total, day) => total + BigInt(day.requests), 0n)
      .toString(),
  };
}

export function recentUsageHeights(values: bigint[]) {
  const maximum = values.reduce(
    (max, value) => (value > max ? value : max),
    0n,
  );
  return values.map((value) =>
    value === 0n || maximum === 0n
      ? 0
      : Math.max(5, Number((value * 100n) / maximum)),
  );
}
