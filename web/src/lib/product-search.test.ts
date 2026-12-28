import { describe, expect, it } from "vitest";
import { matchesProductPage, productSearchState } from "./product-search";

describe("workspace search navigation", () => {
  it.each([
    "/models",
    "/models?q=glm",
    "/models/vendor%2Fmodel%3Av1",
    "/docs/billing",
    "/status",
  ])("retains the workspace for %s", (path) => {
    expect(productSearchState(path)).toEqual({ inConsole: true });
  });
  it.each([
    "/",
    "/console/keys",
    "/console/system/channels",
    "/models-archive",
    "/statuspage",
    "https://example.test/models",
  ])(
    "does not mark a non-resource target %s as a workspace resource",
    (path) => {
      expect(productSearchState(path)).toBeUndefined();
    },
  );
  it("searches translated page labels and canonical paths without depending on demo models", () => {
    expect(matchesProductPage(" 模型 ", "模型广场", "/models")).toBe(true);
    expect(matchesProductPage("MODELS", "模型广场", "/models")).toBe(true);
    expect(
      matchesProductPage("القنوات", "القنوات", "/console/system/channels"),
    ).toBe(true);
    expect(matchesProductPage("doubao", "模型广场", "/models")).toBe(false);
    expect(matchesProductPage(" ", "模型广场", "/models")).toBe(true);
  });
});
