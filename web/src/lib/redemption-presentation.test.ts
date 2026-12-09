import { describe, expect, it } from "vitest";
import {
  formatRedemptionValue,
  redemptionBatch,
  redemptionState,
} from "./redemption-presentation";
import type { Redemption } from "./api/redemption";

describe("redemption amount presentation", () => {
  it("keeps exact sub-cent amounts and removes only redundant zeroes", () => {
    expect(formatRedemptionValue("200000000000")).toBe("$200.00");
    expect(formatRedemptionValue("1000123400000")).toBe("$1,000.1234");
    expect(formatRedemptionValue("1")).toBe("$0.000000001");
    expect(formatRedemptionValue("10000001")).toBe("$0.010000001");
  });

  it("calculates batch totals without converting the amount to a float", () => {
    expect(redemptionBatch("9007199.254740993", "100")).toEqual({
      nano: "9007199254740993",
      count: 100,
      total: "900719925474099300",
    });
    expect(redemptionBatch("0.000000001", "3")?.total).toBe("3");
  });

  it.each(["", "0", "101", "1.5", "1e2", "-1", "01", "2junk"])(
    "rejects invalid counts: %s",
    (count) => {
      expect(redemptionBatch("10", count)).toBeNull();
    },
  );

  it.each(["", "0", "-1", "0.0000000001", "1e3", "NaN"])(
    "rejects invalid values: %s",
    (value) => {
      expect(redemptionBatch(value, "1")).toBeNull();
    },
  );
});

describe("redemption state", () => {
  const code: Redemption = {
    id: 1,
    code: "RD-fixture",
    quota: 1,
    status: 1,
    used_by: 0,
    used_at: 0,
    created_at: 1,
    expired_at: 100,
  };
  it("matches the backend expiration boundary and retains used state", () => {
    expect(redemptionState(code, 100)).toBe("unused");
    expect(redemptionState(code, 101)).toBe("expired");
    expect(redemptionState({ ...code, status: 2 }, 101)).toBe("used");
    expect(redemptionState({ ...code, expired_at: 0 }, 1000)).toBe("unused");
    expect(redemptionState({ ...code, status: 42 }, 101)).toBe("unknown");
  });
});
