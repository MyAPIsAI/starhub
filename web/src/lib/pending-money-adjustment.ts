import { exactNano } from "./money";
import type { MoneyAdjustmentInput } from "./api/money-wallet";

const key = (actor: number) => `starhub.pending-money-adjustment.v1.${actor}`;

export function readPendingMoneyAdjustment(
  actor: number,
): MoneyAdjustmentInput | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key(actor)) ?? "null");
    if (
      !value ||
      !Number.isSafeInteger(value.user_id) ||
      value.user_id <= 0 ||
      typeof value.operation_id !== "string" ||
      !value.operation_id ||
      typeof value.reason !== "string"
    )
      return null;
    exactNano(value.amount_nano);
    exactNano(value.expected_available_nano);
    return value;
  } catch {
    return null;
  }
}

export function savePendingMoneyAdjustment(
  actor: number,
  value: MoneyAdjustmentInput | null,
) {
  if (value) sessionStorage.setItem(key(actor), JSON.stringify(value));
  else sessionStorage.removeItem(key(actor));
}

export function nanoAdjustmentInput(value: string): string {
  const amount = BigInt(value),
    abs = amount < 0n ? -amount : amount;
  return `${amount < 0n ? "-" : ""}${abs / 1000000000n}.${(abs % 1000000000n).toString().padStart(9, "0")}`;
}
