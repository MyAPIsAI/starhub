import { describe, expect, it } from "vitest";
import { localizedVendorName } from "./vendor-labels";

describe("localizedVendorName", () => {
  it("localizes well-known vendor slugs per language", () => {
    expect(localizedVendorName("zhipu", "智谱 AI", "en")).toBe("Zhipu AI");
    expect(localizedVendorName("zhipu", "智谱 AI", "zh")).toBe("智谱 AI");
    expect(localizedVendorName("bytedance", "字节跳动", "ar")).toBe(
      "ByteDance",
    );
    expect(localizedVendorName("bytedance", "字节跳动", "ko")).toBe(
      "바이트댄스",
    );
  });

  it("falls back to the directory display value for unknown slugs", () => {
    expect(localizedVendorName("acme", "Acme Labs", "en")).toBe("Acme Labs");
    expect(localizedVendorName(undefined, "智谱 AI", "en")).toBe("智谱 AI");
  });

  it("falls back to the slug itself when no display exists", () => {
    expect(localizedVendorName("acme", "", "en")).toBe("acme");
    expect(localizedVendorName("zhipu", null, "en")).toBe("Zhipu AI");
  });
});
