import { decimalUsdToNano, formatMoney } from "./money";
import type { Redemption } from "./api/redemption";

export type RedemptionState = "unused" | "used" | "expired" | "unknown";

export function redemptionState(
  code: Redemption,
  now: number,
): RedemptionState {
  if (code.status === 2) return "used";
  if (code.status !== 1) return "unknown";
  return code.expired_at > 0 && now > code.expired_at ? "expired" : "unused";
}

export function formatRedemptionValue(nano: string): string {
  const [whole, fraction] = formatMoney(nano, "detail").split(".");
  return `${whole}.${fraction.replace(/0+$/, "").padEnd(2, "0")}`;
}

export function redemptionBatch(value: string, quantity: string) {
  if (!/^[1-9]\d{0,2}$/.test(quantity)) return null;
  const count = Number(quantity);
  if (count > 100) return null;
  try {
    const nano = decimalUsdToNano(value);
    if (BigInt(nano) <= 0n) return null;
    return { count, nano, total: (BigInt(nano) * BigInt(count)).toString() };
  } catch {
    return null;
  }
}
