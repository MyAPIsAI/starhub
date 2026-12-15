import { describe, expect, it } from "vitest";
import type { PlazaPricing } from "./api/plaza";
import { describePlazaPrice, plazaUnavailableCopy } from "./plaza-pricing";

const unpriced: PlazaPricing = {
  mode: "unpriced",
  input_per_m: null,
  output_per_m: null,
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
  explicit: false,
  currency: "USD",
};

describe("plazaUnavailableCopy", () => {
  it("distinguishes missing channels from missing pricing", () => {
    const channel = plazaUnavailableCopy("channel_missing", "zh");
    const pricing = plazaUnavailableCopy("pricing_not_configured", "zh");
    expect(channel?.detail).toContain("渠道");
    expect(pricing?.detail).toContain("价格");
    expect(channel?.detail).not.toBe(pricing?.detail);
  });

  it("localizes status and detail", () => {
    expect(plazaUnavailableCopy("channel_missing", "en")?.detail).toContain(
      "No enabled channel",
    );
    expect(plazaUnavailableCopy("channel_missing", "ar")?.status).toBe(
      "غير متاح",
    );
  });

  it("falls back to null for absent or unknown reasons", () => {
    expect(plazaUnavailableCopy(null, "zh")).toBeNull();
    expect(plazaUnavailableCopy(undefined, "en")).toBeNull();
    expect(plazaUnavailableCopy("brand_new_reason", "zh")).toBeNull();
  });
});

describe("describePlazaPrice with unavailable reason", () => {
  it("uses the reason copy for unpriced models", () => {
    const info = describePlazaPrice(unpriced, "zh", "channel_missing");
    expect(info.details).toContain("渠道");
    expect(info.mode).toBe("暂不可用");
  });

  it("keeps the generic copy without a reason", () => {
    const info = describePlazaPrice(unpriced, "zh");
    expect(info.details).toContain("尚未配置平台价格");
    expect(info.mode).toBe("待定价");
  });
});
