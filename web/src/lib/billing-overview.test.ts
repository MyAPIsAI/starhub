import { describe, expect, it } from "vitest";
import { billingOverview } from "./billing-overview";
import type { MoneyEntry, SpendableWallet } from "./api/money-wallet";

const now = Date.UTC(2026, 11, 1, 12);
const stamp = (day: string) => Date.parse(day + "T12:00:00Z") / 1000;
const row = (
  sequence: number,
  type: string,
  day: string,
  delta: string,
  available: string,
  reserved = "0",
  spent = "0",
  reserveDelta = "0",
  spentDelta = "0",
): MoneyEntry => ({
  id: sequence,
  user_id: 7,
  sequence,
  operation_id: `fixture-${sequence}`,
  type,
  created_at: stamp(day),
  available_delta_nano: delta,
  reserved_delta_nano: reserveDelta,
  spent_delta_nano: spentDelta,
  available_after_nano: available,
  reserved_after_nano: reserved,
  spent_after_nano: spent,
  reason: "Fixture",
  funding_source: "fixture",
});
const entries = [
  row(
    5,
    "redemption",
    "2026-12-01",
    "25000000000",
    "170000000000",
    "0",
    "5000000000",
  ),
  row(
    4,
    "consumption",
    "2026-11-30",
    "15000000000",
    "145000000000",
    "0",
    "5000000000",
    "-20000000000",
    "5000000000",
  ),
  row(
    3,
    "reservation",
    "2026-11-29",
    "-20000000000",
    "130000000000",
    "20000000000",
    "0",
    "20000000000",
  ),
  row(2, "admin_credit", "2026-11-28", "50000000000", "150000000000"),
  row(1, "opening", "2026-11-10", "100000000000", "100000000000"),
];
const wallet: SpendableWallet = {
  schema: "wallet_v2",
  user_id: 7,
  amount_unit: "usd_nano",
  revision: 5,
  balance_nano: "170000000000",
  reserved_nano: "0",
  total_nano: "170000000000",
  spent_nano: "5000000000",
  api_quota_linked: true,
  simulation_conversion_available: false,
};

describe("billing overview", () => {
  it("uses the UTC month and keeps migrated opening funds out of credits", () => {
    const result = billingOverview(entries, 5, wallet, now)!;
    expect(result.credits).toBe("25000000000");
    expect(result.creditCount).toBe(1);
    expect(result.spent).toBe("0");
    expect(result.latest?.amount).toBe("25000000000");
  });
  it("keeps pre-account history unknown and never treats held funds as spending", () => {
    const result = billingOverview(entries, 5, wallet, now)!;
    expect(result.series[0].exact).toBeNull();
    expect(
      result.series.find((point) => point.date === "2026-11-29")?.exact,
    ).toBe("130000000000");
    expect(result.days).toBe("238");
  });
  it("does not publish partial totals when the bounded page cannot cover the window", () => {
    expect(billingOverview(entries.slice(0, 4), 1001, wallet, now)).toBeNull();
  });
  it("accepts a bounded page with an anchor before the whole reporting horizon", () => {
    const anchor = {
      ...entries[4],
      sequence: 100,
      created_at: stamp("2026-10-01"),
    };
    const recent = entries
      .slice(0, 4)
      .map((entry) => ({ ...entry, sequence: entry.sequence + 99 }));
    expect(
      billingOverview(
        [...recent, anchor],
        104,
        { ...wallet, revision: 104 },
        now,
      )?.credits,
    ).toBe("25000000000");
  });
  it("rejects changed snapshots, foreign owners, sequence gaps and reversed posting times", () => {
    expect(() =>
      billingOverview(entries, 5, { ...wallet, revision: 6 }, now),
    ).toThrow();
    expect(() =>
      billingOverview(entries, 5, { ...wallet, balance_nano: "1" }, now),
    ).toThrow();
    expect(() =>
      billingOverview(
        entries.map((entry) => ({ ...entry, user_id: 8 })),
        5,
        wallet,
        now,
      ),
    ).toThrow();
    expect(() =>
      billingOverview([entries[0], ...entries.slice(2)], 5, wallet, now),
    ).toThrow();
    expect(() =>
      billingOverview(
        [
          entries[0],
          { ...entries[1], created_at: stamp("2026-12-02") },
          ...entries.slice(2),
        ],
        5,
        wallet,
        now,
      ),
    ).toThrow();
  });
  it("retains nano precision in credit totals beyond the safe integer range", () => {
    const amount = "9007199254740993";
    const only = row(1, "admin_credit", "2026-12-01", amount, amount);
    expect(
      billingOverview(
        [only],
        1,
        { ...wallet, revision: 1, balance_nano: amount, spent_nano: "0" },
        now,
      )?.credits,
    ).toBe(amount);
  });
});
