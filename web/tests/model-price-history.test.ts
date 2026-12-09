import { describe, expect, it } from "vitest";
import { modelPriceChanges } from "../src/lib/model-price-history";
const entry = (patch = {}) => ({
  id: 1,
  version: 1,
  key: "model_ratio",
  old_value: '{"model":0,"model-2":3}',
  new_value: '{"model":1,"model-2":4}',
  created_at: 100,
  ...patch,
});
describe("model price change projection", () => {
  it("matches exact model keys and preserves a zero price", () => {
    expect(modelPriceChanges([entry()], "model")).toMatchObject([
      { before: "0", after: "1" },
    ]);
    expect(modelPriceChanges([entry()], "mode")).toEqual([]);
  });
  it("ignores changes to other models and non-price settings", () => {
    expect(
      modelPriceChanges(
        [
          entry({ new_value: '{"model":0,"model-2":4}' }),
          entry({
            key: "secret",
            old_value: "redacted",
            new_value: "redacted",
          }),
        ],
        "model",
      ),
    ).toEqual([]);
  });
  it("distinguishes adding and removing an override", () => {
    expect(
      modelPriceChanges([entry({ old_value: "" })], "model")[0].before,
    ).toBe("—");
    expect(
      modelPriceChanges([entry({ new_value: "{}" })], "model")[0].after,
    ).toBe("—");
  });
  it.each([
    null,
    {},
    [entry({ new_value: "{" })],
    [entry({ created_at: Number.MAX_SAFE_INTEGER })],
  ])("rejects unavailable or malformed evidence", (value) => {
    expect(() => modelPriceChanges(value, "model")).toThrow();
  });
});
