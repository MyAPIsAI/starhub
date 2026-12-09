import { describe, expect, it } from "vitest";
import {
  newVideoMatrixPolicy,
  newVideoPolicy,
  validVideoMatrix,
  videoMatrixExpression,
  videoPolicyFormValid,
} from "../src/lib/video-pricing";
import {
  readServerPricing,
  serverPricingMode,
} from "../src/lib/server-pricing";

describe("video combination pricing", () => {
  it("starts every combination unpriced and preserves an explicit token source", () => {
    const policy = newVideoMatrixPolicy({
      ...newVideoPolicy("expression"),
      max_charge_usd: "1",
    });
    expect(policy.matrix?.rows).toHaveLength(8);
    expect(policy.matrix?.rows.every((row) => row.status === "unpriced")).toBe(
      true,
    );
    expect(policy.matrix?.token_source).toBe("completion_tokens");
    expect(videoPolicyFormValid(policy)).toBe(true);
    expect(videoMatrixExpression(policy.matrix!)).toContain(
      'deny("720p-none", "unpriced")',
    );
  });
  it("keeps zero, free and invalid prices distinct", () => {
    const policy = newVideoMatrixPolicy({
      ...newVideoPolicy("expression"),
      max_charge_usd: "1",
    });
    const matrix = policy.matrix!;
    matrix.rows[0] = {
      ...matrix.rows[0],
      status: "priced",
      unit_prices: { tokens: "0" },
    };
    expect(validVideoMatrix(matrix)).toBe(false);
    matrix.rows[0].status = "free";
    expect(validVideoMatrix(matrix)).toBe(true);
    matrix.rows[0].unit_prices.tokens = "NaN";
    expect(validVideoMatrix(matrix)).toBe(false);
    matrix.rows[0].unit_prices.tokens = "0.000000001";
    expect(validVideoMatrix(matrix)).toBe(false);
    matrix.rows[0].status = "priced";
    expect(validVideoMatrix(matrix)).toBe(true);
    expect(videoMatrixExpression(matrix)).toContain(
      'u("tokens") * 0.000000001 / 1000000',
    );
  });
  it("serializes explicit coverage and requires imported drafts to compile before publish", () => {
    const policy = newVideoMatrixPolicy({
      ...newVideoPolicy("expression"),
      max_charge_usd: "1",
    });
    policy.matrix!.rows[2] = {
      ...policy.matrix!.rows[2],
      status: "priced",
      base_usd: "0.1",
      unit_prices: { tokens: "37", input_images: "0.02" },
    };
    const expression = videoMatrixExpression(policy.matrix!);
    expect(expression.length).toBeGreaterThan(512);
    expect(expression.endsWith(" : reject()")).toBe(true);
    expect(expression).toContain(
      'tier("720p-none", u("tokens") * 37 / 1000000 + u("input_images") * 0.02 + 0.1)',
    );
    expect(
      videoPolicyFormValid({ ...policy, matrix: undefined, expression }),
    ).toBe(false);
  });
  it("reads schema 2 in the shared authoritative pricing projection", () => {
    const policy = newVideoMatrixPolicy({
      ...newVideoPolicy("expression"),
      max_charge_usd: "1",
    });
    const state = readServerPricing({
      version: 1,
      loaded_version: 1,
      atomic_batch: true,
      video_policies: { video: policy },
      options: Object.entries({
        model_ratio: {},
        completion_ratio: {},
        model_price: {},
        model_price_expr: {},
        cache_ratio: 1,
        audio_ratio: 1,
      }).map(([key, value]) => ({ key, value: JSON.stringify(value) })),
    });
    expect(serverPricingMode(state, "video")).toBe("expression");
    expect(state.videoPolicies?.video.matrix?.rows).toHaveLength(8);
    expect(state.videoPolicies?.constructor).toBeUndefined();
  });
});
