import { expect, it } from "vitest";
import { formatTokenCount, parseTokenCount } from "./token-count";
it("uses binary token units while preserving raw values", () => {
  expect(formatTokenCount(1048576)).toBe("1M");
  expect(formatTokenCount(131072)).toBe("128K");
  expect(parseTokenCount("1M")).toBe(1048576);
  expect(parseTokenCount("128k")).toBe(131072);
  expect(parseTokenCount("1048576")).toBe(1048576);
  expect(parseTokenCount("1.5M")).toBe(1572864);
});
it("rejects ambiguous, fractional and unsafe token counts", () => {
  for (const text of ["", "-1", "1e8", "1Kx", "0.1", "99999999999999999999"])
    expect(parseTokenCount(text)).toBeNaN();
});

it("rounds decimal binary units to whole tokens", () => {
  expect(parseTokenCount("1.22M")).toBe(1279263);
  expect(parseTokenCount("1.2K")).toBe(1229);
  expect(parseTokenCount("1.22 m")).toBe(1279263);
  expect(parseTokenCount("0.1")).toBeNaN();
  expect(parseTokenCount("8796093022208K")).toBeNaN();
});
