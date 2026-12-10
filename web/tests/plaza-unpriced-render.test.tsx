import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Language } from "../src/config/placeholders";
import { CatalogPriceSummary } from "../src/components/catalog-price-summary";
import { CatalogPriceComparison } from "../src/components/catalog-price-comparison";
import { plazaToDirectoryModel, type PlazaRow } from "../src/lib/api/plaza";
import { plazaCatalogOffer } from "../src/lib/plaza-pricing";
import { createDefaultPricing } from "../src/lib/model-pricing";

const preferences = vi.hoisted(() => ({ language: "zh" as Language }));
vi.mock("../src/lib/preferences", () => ({
  usePreferences: (selector: (state: { language: Language }) => unknown) =>
    selector(preferences),
}));

const config = createDefaultPricing();
const unpriced = (id: string): PlazaRow =>
  ({
    id,
    name: id,
    tags: id.startsWith("doubao-") ? ["video"] : [],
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
  }) as PlazaRow;

function renderPrice(variant: string, row: PlazaRow, missing = false) {
  const model = plazaToDirectoryModel(row);
  const quote = { model: row, group: "default" };
  const props = {
    model,
    config,
    ...(missing
      ? {
          publicPrice: {
            ...plazaCatalogOffer(quote),
            status: "unknown" as const,
          },
        }
      : { plazaQuote: quote }),
  };
  return renderToStaticMarkup(
    variant === "summary" ? (
      <CatalogPriceSummary {...props} />
    ) : (
      <CatalogPriceComparison {...props} />
    ),
  );
}

describe.each(["summary", "comparison"])("unpriced %s rendering", (variant) => {
  beforeEach(() => {
    preferences.language = "zh";
  });

  it.each([
    ["zh", "待定价", "模型不存在"],
    ["en", "Awaiting pricing", "Model not found"],
    ["ar", "بانتظار التسعير", "النموذج غير موجود"],
  ] as const)(
    "labels known unpriced models in %s without advertising a price",
    (language, label, missing) => {
      preferences.language = language;
      for (const id of [
        "doubao-seedance-2.0",
        "doubao-seedance-2.5",
        "deepseek-v4.1-flash-1017",
      ]) {
        const html = renderPrice(variant, unpriced(id));
        expect(html).toContain('data-public-status="unpriced"');
        expect(html).toContain(label);
        expect(html).toContain("—");
        expect(html).not.toContain(missing);
        expect(html).not.toContain("$");
      }
    },
  );

  it("retains the missing-model message for an unknown model", () => {
    const html = renderPrice(variant, unpriced("missing-model"), true);
    expect(html).toContain('data-public-status="unknown"');
    expect(html).toContain("模型不存在");
    expect(html).not.toContain("待定价");
  });

  it.each([0, 8])(
    "keeps an explicitly configured %s dollar rate priced",
    (amount) => {
      const row = unpriced("glm-5.2");
      row.pricing = {
        ...row.pricing,
        mode: "per_token",
        explicit: true,
        input_per_m: amount,
        output_per_m: amount,
      };
      const html = renderPrice(variant, row);
      expect(html).toContain('data-public-status="ready"');
      expect(html).toContain(`$${amount}`);
      expect(html).not.toContain("待定价");
      expect(html).not.toContain("模型不存在");
    },
  );
});
