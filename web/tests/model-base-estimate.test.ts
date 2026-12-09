import { describe, expect, it } from "vitest";
import {
  estimateModelBaseNano,
  estimateRequestBaseNano,
} from "../src/lib/model-base-estimate";
describe("model base estimates", () => {
  it("keeps decimal precision and rounds only the final nano amount", () => {
    expect(estimateModelBaseNano("0.1", "3", "1.25", 12000, 800)).toBe(
      "1800000",
    );
    expect(estimateModelBaseNano("1e-9", "1", "1", 1, 0)).toBe("1");
    expect(estimateModelBaseNano("1", "1", "0", 12000, 800)).toBe("0");
    expect(estimateRequestBaseNano("0.000000001", "0.1")).toBe("1");
    expect(estimateRequestBaseNano("0", "1")).toBe("0");
    expect(estimateRequestBaseNano("1", "+.5")).toBe("500000000");
    expect(estimateRequestBaseNano("2.", "1e-1")).toBe("200000000");
  });
  it.each([-1, 1.5, NaN, Infinity, 1e10])(
    "rejects invalid usage %s",
    (value) => {
      expect(() => estimateModelBaseNano("1", "1", "1", value, 0)).toThrow();
    },
  );
});
