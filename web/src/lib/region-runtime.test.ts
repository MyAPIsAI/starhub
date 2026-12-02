import { describe, it, expect } from "vitest";
import {
  readStoredContent,
  writeStoredContent,
  readRegionRuntime,
} from "./region-runtime";
describe("regional content retention", () => {
  it("expires content and rejects unversioned or future copies", () => {
    const raw = writeStoredContent({ prompt: "private" }, 1000);
    expect(readStoredContent(raw, 60, 61000)).toEqual({ prompt: "private" });
    expect(readStoredContent(raw, 60, 61001)).toBeNull();
    expect(readStoredContent(raw, 60, 999)).toBeNull();
    expect(readStoredContent('{"prompt":"legacy"}', 60, 1000)).toBeNull();
  });
  it("does not accept unsafe canonical origins or missing policy flags", () => {
    expect(() => readRegionRuntime({})).toThrow();
  });
});
