import { describe, it, expect } from "vitest";
import {
  compactPlazaRate,
  favoriteStorageKey,
  MAX_MODEL_FAVORITES,
  readModelFavorites,
  toggleModelFavorite,
  workspacePage,
  workspaceQuote,
} from "./workspace-models";
import type { PlazaRow } from "./api/plaza";
const row: Pick<PlazaRow, "pricing" | "is_available"> = {
  is_available: true,
  pricing: {
    mode: "per_token",
    input_per_m: 2,
    output_per_m: 8,
    cache_read_per_m: null,
    cache_write_per_m: null,
    per_request: null,
    expression: null,
    official_input_per_m: null,
    official_output_per_m: null,
    official_cache_read_per_m: null,
    official_cache_write_per_m: null,
    official_per_request: null,
    group_ratio: 1,
    explicit: true,
    currency: "USD",
  },
};
describe("workspace model catalog", () => {
  it("keeps favorites bounded, scoped, unique, and literal", () => {
    expect(favoriteStorageKey("7")).not.toBe(favoriteStorageKey("8"));
    const id = "vendor/model,variant";
    expect(
      readModelFavorites(
        JSON.stringify([id, id, null, 7, "", {}, "模型".repeat(50)]),
      ),
    ).toEqual([id]);
    expect(readModelFavorites("{bad")).toEqual([]);
    expect(readModelFavorites('{"__proto__":[]}')).toEqual([]);
    expect(toggleModelFavorite([], id)).toEqual([id]);
    expect(toggleModelFavorite([id], id)).toEqual([]);
    const ids = Array.from(
      { length: MAX_MODEL_FAVORITES },
      (_, i) => `model-${i}`,
    );
    expect(toggleModelFavorite(ids, "overflow")).toBeNull();
    expect(toggleModelFavorite(ids, ids[0])?.length).toBe(49);
    expect(
      readModelFavorites(JSON.stringify([...ids, "overflow"])),
    ).toHaveLength(50);
  });
  it("keeps a real zero and small nonzero rates distinct from missing data", () => {
    expect(compactPlazaRate(0)).toBe("$0.00");
    expect(compactPlazaRate(2)).toBe("$2.00");
    expect(compactPlazaRate(0.000000001)).toBe("$0.000000001");
    expect(compactPlazaRate(1e-15)).toBe("<$0.000000000001");
    for (const value of [null, undefined, -1, Infinity, NaN])
      expect(compactPlazaRate(value)).toBe("—");
  });
  it("uses only a current usable quote as the platform price", () => {
    expect(workspaceQuote(row)).toEqual({
      kind: "platform",
      mode: "tokens",
      input: 2,
      output: 8,
    });
    expect(
      workspaceQuote({
        ...row,
        pricing: { ...row.pricing, input_per_m: 0, output_per_m: null },
      }),
    ).toMatchObject({ kind: "platform", input: 0, output: null });
    expect(workspaceQuote({ ...row, is_available: false })).toEqual({
      kind: "unavailable",
      mode: "unknown",
    });
    expect(
      workspaceQuote({
        ...row,
        is_available: false,
        pricing: { ...row.pricing, official_input_per_m: 3 },
      }),
    ).toEqual({ kind: "reference", mode: "tokens", input: 3, output: null });
    expect(
      workspaceQuote({ ...row, pricing: { ...row.pricing, currency: "CNY" } }),
    ).toEqual({ kind: "unavailable", mode: "unknown" });
  });
  it("does not turn conditional base fields into fixed token prices", () => {
    expect(
      workspaceQuote({ ...row, pricing: { ...row.pricing, mode: "tiered" } }),
    ).toEqual({ kind: "platform", mode: "conditional" });
    expect(
      workspaceQuote({
        ...row,
        pricing: { ...row.pricing, mode: "per_request", per_request: 0 },
      }),
    ).toEqual({ kind: "platform", mode: "request", amount: 0 });
    expect(
      workspaceQuote({ ...row, pricing: { ...row.pricing, mode: "unpriced" } }),
    ).toEqual({ kind: "unavailable", mode: "unknown" });
  });
  it.each([null, "bad", "0", "-1", "1.5", "9007199254740993"])(
    "normalizes invalid page %s",
    (value) => expect(workspacePage(value)).toBe(1),
  );
  it("preserves valid paging", () => {
    expect(workspacePage("2")).toBe(2);
    expect(workspacePage("1000000000")).toBe(1000000000);
  });
});
