import { describe, expect, it } from "vitest";
import {
  ownPrice,
  serverOutputUnitPrice,
  completionRatioForOutputPrice,
  hasServerModelPricing,
  readServerPricing,
  replaceServerModelRatios,
  serverPricingMode,
  validServerRatio,
  validServerRequestPrice,
  replaceServerRequestPrice,
  replaceServerExpression,
  validServerExpression,
  replaceServerModelPricing,
  replaceServerDetailRatios,
} from "../src/lib/server-pricing";
import { newVideoPolicy } from "../src/lib/video-pricing";
const fixture = {
  version: 3,
  loaded_version: 2,
  atomic_batch: true,
  options: [
    { key: "model_ratio", value: '{"actual":2.5,"unrelated":0}' },
    { key: "completion_ratio", value: '{"actual":4,"unrelated":0}' },
    { key: "model_price", value: '{"flat":0.1}' },
    { key: "model_price_expr", value: '{"dynamic":"requests * 0.1"}' },
    { key: "cache_ratio", value: "0.5" },
    { key: "audio_ratio", value: "40" },
  ],
};
describe("server token pricing", () => {
  it("separates output USD prices from completion ratios", () => {
    expect(serverOutputUnitPrice(8, 28)).toBe("224");
    expect(serverOutputUnitPrice(20, 100)).toBe("2000");
    expect(completionRatioForOutputPrice("8", "28")).toBe("3.5");
    expect(completionRatioForOutputPrice("20", "100")).toBe("5");
    expect(serverOutputUnitPrice(8, "3.5")).toBe("28");
    expect(serverOutputUnitPrice("0.1", "0.2")).toBe("0.02");
    expect(serverOutputUnitPrice(1e-8, 0.5)).toBe("0.000000005");
    expect(serverOutputUnitPrice(undefined, 28)).toBeUndefined();
    expect(serverOutputUnitPrice("", 28)).toBeUndefined();
    expect(completionRatioForOutputPrice("0", "28")).toBe("");
    expect(completionRatioForOutputPrice("0", "0")).toBe("0");
  });
  it("reads explicit video contracts without inheriting prototype-like model IDs", () => {
    const state = readServerPricing({
      ...fixture,
      video_policies: { video: { ...newVideoPolicy(), per_request_usd: "0" } },
    });
    expect(hasServerModelPricing(state, "video")).toBe(true);
    expect(serverPricingMode(state, "video")).toBe("per_request");
    expect(hasServerModelPricing(state, "constructor")).toBe(false);
    for (const value of [null, [], { video: { mode: "unexpected" } }])
      expect(() =>
        readServerPricing({ ...fixture, video_policies: value }),
      ).toThrow();
  });
  it("distinguishes missing prices from explicit zero and inherited properties", () => {
    const state = readServerPricing(fixture);
    expect(hasServerModelPricing(state, "missing")).toBe(false);
    expect(hasServerModelPricing(state, "constructor")).toBe(false);
    for (const id of ["actual", "unrelated", "flat", "dynamic"])
      expect(hasServerModelPricing(state, id)).toBe(true);
  });
  it("preserves unrelated exact server entries and explicit zero when replacing a paired model rate", () => {
    const state = readServerPricing(fixture),
      options = replaceServerModelRatios(state, "actual", "3", "5");
    expect(options).toHaveLength(2);
    expect(JSON.parse(options[0].value)).toEqual({ actual: 3, unrelated: 0 });
    expect(JSON.parse(options[1].value)).toEqual({ actual: 5, unrelated: 0 });
    expect(state.input.actual).toBe(2.5);
    expect(ownPrice(state.input, "missing")).toBeUndefined();
    expect(ownPrice(state.input, "unrelated")).toBe(0);
    expect(state.version).toBe(3);
    expect(state.loaded_version).toBe(2);
  });
  it("handles prototype-like model IDs without inheriting a configured rate", () => {
    const state = readServerPricing(fixture);
    expect(ownPrice(state.input, "constructor")).toBeUndefined();
    const options = replaceServerModelRatios(state, "__proto__", "1", "2");
    expect(Object.hasOwn(JSON.parse(options[0].value), "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(state.input)).toBe(Object.prototype);
  });
  it("keeps per-request and expression modes outside the token editor", () => {
    const state = readServerPricing(fixture);
    expect(serverPricingMode(state, "flat")).toBe("per_request");
    expect(serverPricingMode(state, "dynamic")).toBe("expression");
    for (const id of ["flat", "dynamic"])
      expect(() => replaceServerModelRatios(state, id, "1", "2")).toThrow();
  });
  it("edits only an existing request price while preserving unrelated prices and inactive zero entries", () => {
    const state = readServerPricing(fixture);
    state.perRequest = { flat: 0.1, other: 0.0000001, inactive: 0 };
    const before = structuredClone(state);
    expect(replaceServerRequestPrice(state, "flat", "2.5e-4")).toEqual([
      {
        key: "model_price",
        value: JSON.stringify({ flat: 0.00025, other: 0.0000001, inactive: 0 }),
      },
    ]);
    expect(state).toEqual(before);
    for (const id of ["actual", "dynamic", "missing", "inactive"])
      expect(() => replaceServerRequestPrice(state, id, "1")).toThrow();
    state.expressions.flat = "requests * 0.2";
    expect(() => replaceServerRequestPrice(state, "flat", "1")).toThrow();
  });
  it.each(["0.000000001", "1e-7", "10000"])(
    "accepts request price %s",
    (value) => {
      expect(validServerRequestPrice(value)).toBe(true);
    },
  );
  it.each(["", "0", "-1", "1e-999", "NaN", "Infinity", "0x10", "10000.01"])(
    "rejects request price or mode change %s",
    (value) => {
      expect(validServerRequestPrice(value)).toBe(false);
      expect(() =>
        replaceServerRequestPrice(readServerPricing(fixture), "flat", value),
      ).toThrow();
    },
  );
  it("preserves expression maps and fallback prices while editing only the selected existing rule", () => {
    const state = readServerPricing(fixture);
    state.expressions.other = "0";
    const before = structuredClone(state),
      expression = "total_tokens <= 1000 ? 0 : 0.001";
    expect(replaceServerExpression(state, "dynamic", expression)).toEqual([
      {
        key: "model_price_expr",
        value: JSON.stringify({ dynamic: expression, other: "0" }),
      },
    ]);
    expect(state).toEqual(before);
    for (const id of ["flat", "actual", "missing"])
      expect(() => replaceServerExpression(state, id, expression)).toThrow();
  });
  it("matches the engine byte limit and prevents empty mode changes without duplicating server grammar", () => {
    expect(validServerExpression("0")).toBe(true);
    expect(validServerExpression("1".repeat(512))).toBe(true);
    for (const expression of ["", " \n ", "1".repeat(513), "界".repeat(171)]) {
      expect(validServerExpression(expression)).toBe(false);
      expect(() =>
        replaceServerExpression(
          readServerPricing(fixture),
          "dynamic",
          expression,
        ),
      ).toThrow();
    }
  });
  it("atomically removes higher-priority overrides when selecting token pricing and preserves every other model", () => {
    const state = readServerPricing(fixture);
    state.expressions.actual = "0.005";
    state.perRequest.actual = 0.1;
    const before = structuredClone(state),
      options = replaceServerModelPricing(state, "actual", {
        mode: "per_token",
        input: "0",
        completion: "2",
      });
    expect(
      Object.fromEntries(options.map((o) => [o.key, JSON.parse(o.value)])),
    ).toEqual({
      model_price_expr: { dynamic: "requests * 0.1" },
      model_price: { flat: 0.1 },
      model_ratio: { actual: 0, unrelated: 0 },
      completion_ratio: { actual: 2, unrelated: 0 },
    });
    expect(state).toEqual(before);
  });
  it("switches expression to per-request by removing only that expression and retaining fallback ratios", () => {
    const state = readServerPricing(fixture);
    const options = replaceServerModelPricing(state, "dynamic", {
      mode: "per_request",
      price: "0.005",
    });
    expect(options).toEqual([
      { key: "model_price_expr", value: "{}" },
      {
        key: "model_price",
        value: JSON.stringify({ flat: 0.1, dynamic: 0.005 }),
      },
    ]);
    expect(
      replaceServerModelPricing(state, "new", {
        mode: "expression",
        expression: "0",
      }),
    ).toEqual([
      {
        key: "model_price_expr",
        value: JSON.stringify({ ...state.expressions, new: "0" }),
      },
    ]);
    expect(() =>
      replaceServerModelPricing(state, "dynamic", {
        mode: "per_request",
        price: "0",
      }),
    ).toThrow();
  });
  it("removes prototype-like model overrides without affecting unrelated keys", () => {
    const state = readServerPricing(fixture);
    state.perRequest = JSON.parse('{"__proto__":0.1,"flat":0.2}');
    const options = replaceServerModelPricing(state, "__proto__", {
      mode: "per_token",
      input: "1",
      completion: "2",
    });
    expect(JSON.parse(options[0].value)).toEqual({ flat: 0.2 });
    expect(Object.hasOwn(JSON.parse(options[1].value), "__proto__")).toBe(true);
  });
  it("retains exact detail multipliers and saves only two bounded scalar options", () => {
    const state = readServerPricing(fixture);
    expect(state.cache).toBe(0.5);
    expect(state.audio).toBe(40);
    expect(replaceServerDetailRatios("0", "1e3")).toEqual([
      { key: "cache_ratio", value: "0" },
      { key: "audio_ratio", value: "1000" },
    ]);
    for (const invalid of ["", "-1", "1000.01", "NaN", "Infinity", "0x10"]) {
      expect(() => replaceServerDetailRatios(invalid, "1")).toThrow();
      expect(() => replaceServerDetailRatios("1", invalid)).toThrow();
    }
  });
  it("rejects missing, malformed and unsupported snapshots instead of inventing prices", () => {
    for (const value of [
      { ...fixture, atomic_batch: undefined },
      { ...fixture, version: Number.MAX_SAFE_INTEGER + 1 },
      { ...fixture, loaded_version: -1 },
      { ...fixture, options: fixture.options.slice(1) },
      {
        ...fixture,
        options: [...fixture.options.slice(1), fixture.options[1]],
      },
      {
        ...fixture,
        options: fixture.options.map((o) =>
          o.key === "model_ratio" ? { ...o, value: "null" } : o,
        ),
      },
      {
        ...fixture,
        options: fixture.options.map((o) =>
          o.key === "model_ratio" ? { ...o, value: '{"bad":-1}' } : o,
        ),
      },
      {
        ...fixture,
        options: fixture.options.map((o) =>
          o.key === "audio_ratio" ? { ...o, value: "1001" } : o,
        ),
      },
    ])
      expect(() => readServerPricing(value)).toThrow();
  });
  it.each(["0", ".5", "1e-7", "1000000000"])(
    "accepts finite configured ratio %s",
    (value) => expect(validServerRatio(value)).toBe(true),
  );
  it.each(["", "-1", "NaN", "Infinity", "0x10", "1e999", "1000000001"])(
    "rejects invalid ratio %s",
    (value) => expect(validServerRatio(value)).toBe(false),
  );
});
