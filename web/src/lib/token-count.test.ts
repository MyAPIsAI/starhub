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

it("rounds decimal units exactly at half-token boundaries", () => {
  expect(parseTokenCount("1.0004882812499999K")).toBe(1024);
  expect(parseTokenCount("1.00048828125K")).toBe(1025);
  expect(parseTokenCount("1.2200007438659667M")).toBe(1279263);
  expect(parseTokenCount("1.220000743865966796875M")).toBe(1279264);
  expect(parseTokenCount("4398046511103.9985K")).toBe(4503599627370494);
});

it("checks decimal fractions and safe bounds before converting to Number", () => {
  expect(parseTokenCount("9007199254740991.1")).toBeNaN();
  expect(parseTokenCount("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
  expect(parseTokenCount("9007199254740992")).toBeNaN();
  expect(parseTokenCount("8796093022207.999K")).toBe(Number.MAX_SAFE_INTEGER);
  expect(parseTokenCount("8796093022207.9999K")).toBeNaN();
  expect(parseTokenCount("000128.000")).toBe(128);
  expect(parseTokenCount("9".repeat(10000) + "M")).toBeNaN();
});

it("requires positive inputs to represent at least one token", () => {
  for (const text of ["0.0001K", "0.0000001M", "0.0004882812499999K"])
    expect(parseTokenCount(text)).toBeNaN();
  expect(parseTokenCount("0.00048828125K")).toBe(1);
  for (const text of ["0", "0K", "0.000M", "000.000"])
    expect(parseTokenCount(text)).toBe(0);
});
