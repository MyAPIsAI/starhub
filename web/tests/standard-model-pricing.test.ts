import { describe, expect, it } from "vitest";
import {
  formatStandardPrice,
  summarizeStandardPricing,
} from "../src/lib/standard-model-pricing";
import type { ServerPricing } from "../src/lib/server-pricing";
import { newVideoPolicy, newVideoMatrixPolicy } from "../src/lib/video-pricing";

const pricing = (patch: Partial<ServerPricing> = {}): ServerPricing => ({
  version: 1,
  loaded_version: 1,
  atomic_batch: true,
  options: [],
  input: {},
  completion: {},
  perRequest: {},
  expressions: {},
  cache: 1,
  audio: 1,
  ...patch,
});
describe("standard pricing summaries", () => {
  it("distinguishes unavailable, missing, routing and explicit zero prices", () => {
    expect(summarizeStandardPricing(undefined, "x").kind).toBe("unknown");
    expect(summarizeStandardPricing(pricing(), "x").kind).toBe("unpriced");
    expect(
      summarizeStandardPricing(pricing({ perRequest: { x: 0 } }), "x").kind,
    ).toBe("unpriced");
    expect(summarizeStandardPricing(pricing(), "myapis-auto").kind).toBe(
      "auto",
    );
    expect(
      summarizeStandardPricing(
        pricing({ input: { x: 0 }, completion: { x: 4 } }),
        "x",
      ),
    ).toMatchObject({ kind: "token", input: "0", output: "0" });
  });
  it("uses exact decimal output multiplication and keeps incomplete rates unknown", () => {
    expect(
      summarizeStandardPricing(
        pricing({ input: { x: 2.1 }, completion: { x: 4 } }),
        "x",
      ),
    ).toMatchObject({ input: "2.1", output: "8.4", cacheRatio: 1 });
    expect(
      summarizeStandardPricing(
        pricing({ input: { x: 1e-9 }, completion: { x: 0.3 } }),
        "x",
      ).output,
    ).toBe("0.0000000003");
    expect(
      summarizeStandardPricing(pricing({ input: { x: 2 } }), "x").output,
    ).toBeUndefined();
  });
  it("honors expression and request precedence without using official metadata", () => {
    expect(
      summarizeStandardPricing(
        pricing({ input: { x: 5 }, perRequest: { x: 2 } }),
        "x",
      ),
    ).toMatchObject({ kind: "request", price: "2" });
    expect(
      summarizeStandardPricing(
        pricing({
          input: { x: 5 },
          perRequest: { x: 2 },
          expressions: { x: "total_tokens * 0.1" },
        }),
        "x",
      ),
    ).toMatchObject({ kind: "expression", expression: "total_tokens * 0.1" });
  });
  it.each([
    ["total_output_seconds * 0.05", "seconds"],
    ["output_count * 0.1", "count"],
    [
      "height <= 720 ? total_output_seconds * 0.05 : total_output_seconds * 0.1",
      "resolution",
    ],
    ["0.5 + total_output_seconds * 0.05", "fixed_seconds"],
  ])(
    "recognizes only saved supported unit templates: %s",
    (expression, kind) => {
      const policy = {
        ...newVideoPolicy("expression"),
        expression,
        max_charge_usd: "100",
      };
      expect(
        summarizeStandardPricing(
          pricing({ videoPolicies: { x: policy } }),
          "x",
        ),
      ).toMatchObject({ kind: "unit", unit: { kind } });
    },
  );
  it("keeps arbitrary expressions and invalid video policies distinct", () => {
    const policy = {
      ...newVideoPolicy("expression"),
      expression: "total_output_seconds > 5 ? 1 : 0",
      max_charge_usd: "100",
    };
    expect(
      summarizeStandardPricing(pricing({ videoPolicies: { x: policy } }), "x")
        .kind,
    ).toBe("expression");
    expect(
      summarizeStandardPricing(
        pricing({ videoPolicies: { x: { ...policy, max_charge_usd: "bad" } } }),
        "x",
      ).kind,
    ).toBe("unknown");
  });
  it("counts priced, free, unpriced and disabled conditions separately", () => {
    const policy = newVideoMatrixPolicy({
      ...newVideoPolicy(),
      max_charge_usd: "100",
    });
    const rows = policy.matrix!.rows;
    rows[0] = { ...rows[0], status: "priced", unit_prices: { tokens: "5" } };
    rows[1] = { ...rows[1], status: "free", unit_prices: { tokens: "0" } };
    rows[2] = { ...rows[2], status: "disabled" };
    expect(
      summarizeStandardPricing(pricing({ videoPolicies: { x: policy } }), "x"),
    ).toMatchObject({
      kind: "matrix",
      matrix: { priced: 1, free: 1, unpriced: 5, disabled: 1 },
    });
  });
  it("retains contractually unbilled video input and explicit free requests", () => {
    const policy = {
      ...newVideoPolicy("per_token"),
      output_per_m: "5",
      max_charge_usd: "100",
    };
    expect(
      summarizeStandardPricing(pricing({ videoPolicies: { x: policy } }), "x"),
    ).toMatchObject({
      kind: "token",
      output: "5",
      inputNotBilled: true,
      outputNotBilled: false,
    });
    expect(
      summarizeStandardPricing(
        pricing({
          videoPolicies: { x: { ...newVideoPolicy(), per_request_usd: "0" } },
        }),
        "x",
      ),
    ).toMatchObject({ kind: "request", price: "0" });
  });
  it.each([
    [undefined, "—"],
    ["bad", "—"],
    ["0", "$0.00"],
    ["2.1", "$2.10"],
    ["0.0000000003", "$0.0000000003"],
    ["1000000000000000000", "$1,000,000,000,000,000,000.00"],
  ])("formats %s without losing nonzero prices", (value, expected) =>
    expect(formatStandardPrice(value)).toBe(expected),
  );
});
