import { describe, expect, it } from "vitest";
import {
  validateBillingOverview,
  type BillingOverview,
} from "./billing-overview";

const now = Date.UTC(2026, 11, 3, 12) / 1000;
const sample = (): BillingOverview => ({
  schema: "billing_overview_v1",
  user_id: 7,
  amount_unit: "usd_nano",
  revision: 9731,
  as_of: now,
  month: "2026-12-01",
  credits: "9007199254740993",
  creditCount: 1,
  debits: "-1",
  spent: "25",
  latest: { amount: "5", date: "2026-10-01" },
  days: null,
  series: Array.from({ length: 30 }, (_, index) => ({
    date: new Date((Math.floor(now / 86400) - 29 + index) * 86400000)
      .toISOString()
      .slice(0, 10),
    exact: index < 20 ? null : "170046626500",
  })),
});

describe("server billing overview", () => {
  it("accepts large journals without downloading or limiting their entries", () => {
    const result = validateBillingOverview(sample(), 7);
    expect(result.revision).toBe(9731);
    expect(result.series.at(-1)?.value).toBe(170.0466265);
    expect(result.credits).toBe("9007199254740993");
    expect(result.latest?.date).toBe("2026-10-01");
    expect(result.series[0].exact).toBeNull();
  });
  it.each([
    { user_id: 8 },
    { schema: "wallet_v2" },
    { amount_unit: "usd" },
    { revision: 0 },
    { credits: "-1" },
    { debits: "1" },
    { spent: "-1" },
    { creditCount: -1 },
    { month: "2026-11-01" },
    { days: "-1" },
    { days: 1 },
    { latest: { amount: "5", date: "2026-02-31" } },
    { latest: { amount: "5", date: "2027-01-01" } },
  ])("rejects foreign owners or inconsistent summaries: %j", (change) => {
    expect(() =>
      validateBillingOverview({ ...sample(), ...change } as BillingOverview, 7),
    ).toThrow();
  });
  it("rejects missing, reordered or unknown current balances", () => {
    const value = sample();
    expect(() =>
      validateBillingOverview({ ...value, series: value.series.slice(1) }, 7),
    ).toThrow();
    expect(() =>
      validateBillingOverview(
        { ...value, series: [...value.series].reverse() },
        7,
      ),
    ).toThrow();
    value.series[29].exact = null;
    expect(() => validateBillingOverview(value, 7)).toThrow();
  });
});
