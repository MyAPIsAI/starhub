import { describe, expect, it } from "vitest";
import { safeAuthReturn, loginReturnURL } from "./auth-return";

describe("authentication return destinations", () => {
  it.each([
    "/console/usage?days=30#models",
    "/console/keys?create=1",
    "/admin?tab=customers",
    "/finance",
  ])("retains %s", (path) => {
    expect(safeAuthReturn(path)).toBe(path);
    expect(
      new URLSearchParams(loginReturnURL(path).split("?")[1]).get("returnTo"),
    ).toBe(path);
  });
  it.each([
    "https://outside.invalid/console",
    "//outside.invalid",
    "/console/../../login",
    "/login",
    "/register",
    "/console/%5coutside",
    "/console\n",
    "/console/%xx",
    undefined,
  ])("rejects %s", (path) => {
    expect(safeAuthReturn(path)).toBe("/console");
  });
});
