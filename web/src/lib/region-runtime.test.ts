import { describe, it, expect } from "vitest";
import {
  readStoredContent,
  writeStoredContent,
  readRegionRuntime,
} from "./region-runtime";
describe("regional content retention", () => {
  const policy = {
    profile_id: "default",
    revision: 0,
    brand_name: "MyAPIs",
    brand_byline: "",
    canonical_origin: "",
    session_ttl_seconds: 600,
    cookie_same_site: "lax",
    cookie_secure_only: false,
    browser_content_allowed: false,
    browser_retention_seconds: 60,
    responses_storage_allowed: false,
    async_content_allowed: false,
  };
  it("expires content and rejects unversioned or future copies", () => {
    const raw = writeStoredContent({ prompt: "private" }, 1000);
    expect(readStoredContent(raw, 60, 61000)).toEqual({ prompt: "private" });
    expect(readStoredContent(raw, 60, 61001)).toBeNull();
    expect(readStoredContent(raw, 60, 999)).toBeNull();
    expect(readStoredContent('{"prompt":"legacy"}', 60, 1000)).toBeNull();
  });
  it("does not accept unsafe canonical origins or missing policy flags", () => {
    expect(() => readRegionRuntime({})).toThrow();
    expect(() =>
      readRegionRuntime({
        ...policy,
        canonical_origin: "https://user:secret@example.com",
      }),
    ).toThrow();
    expect(
      readRegionRuntime({
        ...policy,
        canonical_origin: "https://EXAMPLE.COM:443/",
      }).canonical_origin,
    ).toBe("https://example.com");
  });
});
