import { describe, expect, it } from "vitest";
import { describePlazaPrice } from "../src/lib/plaza-pricing";
import type { PlazaPricing } from "../src/lib/api/plaza";
import {
  buildVideoExpression,
  newVideoPolicy,
  parseVideoExpression,
  videoPolicyDraftDirty,
  videoPolicyFormValid,
  type VideoPricingDraft,
} from "../src/lib/video-pricing";

describe("explicit video pricing contracts", () => {
  it("labels output-only video quotes and fixed task units without fake missing inputs", () => {
    const price: PlazaPricing = {
      mode: "per_token",
      input_per_m: null,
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
      video_policy: {
        ...newVideoPolicy("per_token"),
        output_per_m: "8",
        max_charge_usd: "1",
      },
    };
    expect(describePlazaPrice(price, "en")).toMatchObject({
      value: "$8",
      unit: "Output · USD / million tokens",
    });
    expect(
      describePlazaPrice(
        { ...price, mode: "per_request", per_request: 0.2 },
        "en",
      ),
    ).toMatchObject({ value: "$0.2", unit: "USD / task" });
    expect(
      describePlazaPrice(
        { ...price, mode: "tiered", expression: "total_output_seconds * 0.05" },
        "en",
      ).details,
    ).toBe("total_output_seconds * 0.05");
  });
  it("keeps zero request prices distinct from missing prices", () => {
    const empty = newVideoPolicy();
    expect(videoPolicyFormValid(empty)).toBe(false);
    expect(videoPolicyFormValid({ ...empty, per_request_usd: "0" })).toBe(true);
    const draft = {
      scope: "fixture",
      version: 1,
      policy: empty,
      original: null,
      modes: {},
      group: "default",
      status: "succeeded",
      facts: {},
      removeTokenSchedule: false,
    } satisfies VideoPricingDraft;
    expect(videoPolicyDraftDirty(draft)).toBe(false);
    expect(
      videoPolicyDraftDirty({
        ...draft,
        policy: { ...empty, per_request_usd: "0" },
      }),
    ).toBe(true);
  });
  it("preserves custom formulas and compiles visual prices without losing decimal strings", () => {
    expect(
      parseVideoExpression("max(0.10, completion_tokens * 8 / 1000000)"),
    ).toBeNull();
    const source =
      "height <= 720 ? total_output_seconds * 0.050000001 : total_output_seconds * 0.080000009";
    const parsed = parseVideoExpression(source);
    expect(parsed).not.toBeNull();
    expect(buildVideoExpression(parsed!)).toBe(source);
    const emptyRate = {
      ...newVideoPolicy("expression"),
      expression: "total_output_seconds * ",
      max_charge_usd: "1",
    };
    expect(parseVideoExpression(emptyRate.expression)?.prices).toEqual([""]);
    expect(videoPolicyFormValid(emptyRate)).toBe(false);
  });
});
