import { describe, expect, it } from "vitest";
import {
  describePlazaPrice,
  plazaCatalogOffer,
} from "../src/lib/plaza-pricing";
import { plazaToDirectoryModel, type PlazaRow } from "../src/lib/api/plaza";

describe("unpriced video catalog", () => {
  const row = {
    id: "doubao-seedance-2.0",
    name: "doubao-seedance-2.0",
    tags: ["video"],
    protocols: ["OpenAI"],
    available_groups: ["default"],
    is_available: false,
    pricing: {
      mode: "unpriced",
      explicit: false,
      input_per_m: null,
      output_per_m: null,
      per_request: null,
    },
  } as PlazaRow;
  it("keeps video capability independent of pricing and hides fallback prices", () => {
    const model = plazaToDirectoryModel(row);
    expect(model.capabilities).toEqual(["video"]);
    expect(model.online).toBe(false);
    for (const lang of ["zh", "en", "ar"] as const) {
      const display = describePlazaPrice(row.pricing, lang);
      expect(display.value).toBe("—");
      expect(display.hasAmount).toBe(false);
      expect(display.mode).not.toContain("Conditional");
    }
    expect(plazaCatalogOffer({ model, group: "default" }).status).toBe(
      "unpriced",
    );
    expect(plazaCatalogOffer({ model, group: "default" }).mode).toBeNull();
  });
});
