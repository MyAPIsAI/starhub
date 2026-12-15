import type { DirectoryModel } from "../config/model-directory";
import type { PricingCatalogConfig } from "../config/models";
import type { PublicCatalogPrice } from "../lib/catalog-public-pricing";
import { getOfficialReference } from "../lib/official-reference";
import { usePreferences } from "../lib/preferences";
import { describeDirectoryRate } from "./directory-price";
import "./catalog-price-summary.css";
import { TimePricingNote } from "./time-pricing-note";
import {
  describePlazaPrice,
  plazaAmounts,
  plazaCatalogOffer,
  plazaOfficialReference,
  plazaUnavailableCopy,
  type PlazaQuote,
} from "../lib/plaza-pricing";

/** Browse-level prices; sources, conditions and estimates belong to model detail. */
export function CatalogPriceSummary({
  model,
  config,
  publicPrice,
  plazaQuote,
  expanded = false,
}: {
  model: DirectoryModel;
  config: PricingCatalogConfig;
  publicPrice?: PublicCatalogPrice;
  plazaQuote?: PlazaQuote;
  expanded?: boolean;
}) {
  const lang = usePreferences((state) => state.language);
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const offer = plazaQuote ? plazaCatalogOffer(plazaQuote) : publicPrice!;
  const reference = plazaQuote
    ? plazaOfficialReference(plazaQuote.model.pricing)
    : model.kind === "smart"
      ? null
      : getOfficialReference(model.id, config);
  const rate = offer.status === "ready" ? offer.price?.rates[0] : undefined;
  const unavailableReason = plazaQuote
    ? plazaQuote.model.unavailable_reason
    : null;
  const info = plazaQuote
    ? describePlazaPrice(plazaQuote.model.pricing, lang, unavailableReason)
    : rate
      ? describeDirectoryRate(rate, lang)
      : null;
  const amounts = plazaQuote ? plazaAmounts(plazaQuote.model.pricing) : rate;
  const officialLabel =
    reference?.status === "legacy"
      ? text("历史参考", "Historical", "مرجع تاريخي")
      : text("官方参考", "Official", "مرجع رسمي");
  const publicLabel = plazaQuote
    ? text("平台报价", "Platform price", "سعر المنصة")
    : text("平台最低", "Platform from", "سعر المنصة من");
  const tokenUnit = text(
    "美元 / 百万词元",
    "USD / million tokens",
    "دولار / مليون رمز",
  );
  // Reason-aware short label: "Awaiting pricing" only when the cause is
  // really missing pricing; channel or group causes read as unavailable.
  const unavailableCopy = plazaUnavailableCopy(unavailableReason, lang);
  const statusLabels = {
    unpriced:
      unavailableCopy?.status ??
      text("待定价", "Awaiting pricing", "بانتظار التسعير"),
    unknown: text("模型不存在", "Model not found", "النموذج غير موجود"),
    offline: text("已下架", "Retired", "متوقف"),
    "no-public-group": text(
      "暂无公开报价",
      "No public offer",
      "لا يوجد عرض عام",
    ),
    "no-resource": text(
      "暂无公开可用资源",
      "No public resource",
      "لا يوجد مورد عام متاح",
    ),
    "quote-error": text(
      plazaQuote ? "报价暂不可用" : "暂无法确定最低价",
      plazaQuote ? "Quote unavailable" : "Minimum unavailable",
      plazaQuote ? "السعر غير متاح" : "تعذر تحديد أقل سعر",
    ),
    ready: "",
  };
  const amount = (value: string | number | undefined) =>
    value === undefined ? "—" : `$${value}`;
  const unitLabel = (unit: "image" | "second" | "request") =>
    ({
      image: text("美元 / 张", "USD / image", "دولار / صورة"),
      second: text("美元 / 秒", "USD / second", "دولار / ثانية"),
      request: text("美元 / 次", "USD / request", "دولار / طلب"),
    })[unit];
  const tokenComparison =
    (plazaQuote
      ? plazaQuote.model.pricing.mode === "per_token"
      : rate?.rule.mode === "tokens") &&
    (!reference || reference.rate.mode === "tokens");
  const officialTokens =
    reference?.rate.mode === "tokens" ? reference.rate.pricing : null;
  const specificationPrice =
    rate?.rule.mode === "unit" &&
    Boolean(
      rate.rule.conditionRates?.length ||
      Object.keys(rate.attributes ?? {}).length,
    );
  const platformValue = plazaQuote
    ? info?.value
    : rate?.rule.mode === "expression"
      ? text("按用量计价", "Usage-based pricing", "حسب الاستخدام")
      : specificationPrice
        ? text("按规格计价", "Specification pricing", "حسب المواصفات")
        : (info?.value ??
          text("查看计价详情", "See pricing details", "عرض تفاصيل التسعير"));
  const showPlatformAmount =
    (plazaQuote
      ? plazaQuote.model.pricing.mode !== "tiered"
      : rate?.rule.mode !== "expression") && !specificationPrice;

  return (
    <div
      className="catalog-model-price catalog-price-summary"
      data-public-group={plazaQuote?.group ?? offer.groupId ?? ""}
      data-public-status={offer.status}
    >
      {offer.status !== "ready" ? (
        <div className="catalog-price-summary-message" data-price-kind="public">
          <span className="catalog-price-summary-label">{publicLabel}</span>
          <span className="catalog-price-summary-value">
            {statusLabels[offer.status]}
            {offer.status === "unpriced" && (
              <>
                {" "}
                · <bdi dir="ltr">—</bdi>
              </>
            )}
          </span>
          {offer.status === "unpriced" && info?.details && (
            <span className="catalog-price-summary-note">{info.details}</span>
          )}
        </div>
      ) : model.kind === "smart" ? (
        <div className="catalog-price-summary-message" data-price-kind="public">
          <span className="catalog-price-summary-label">
            {text("智能路由计费", "Routing pricing", "تسعير التوجيه")}
          </span>
          <span className="catalog-price-summary-value">
            {text(
              "按实际模型计费",
              "Billed by the actual model",
              "بسعر النموذج الفعلي",
            )}
          </span>
        </div>
      ) : tokenComparison ? (
        <>
          <span className="catalog-price-summary-unit">
            {expanded
              ? text("价格对照", "Price comparison", "مقارنة الأسعار")
              : tokenUnit}
          </span>
          <table className="catalog-price-summary-table">
            <caption className="sr-only">
              {text(
                `${model.name} 输入与输出价格`,
                `${model.name} input and output prices`,
                `أسعار الإدخال والإخراج لـ ${model.name}`,
              )}
            </caption>
            <thead>
              <tr>
                <th scope="col">
                  <span className={expanded ? undefined : "sr-only"}>
                    {text("用量", "Usage", "الاستخدام")}
                  </span>
                </th>
                <th scope="col">{officialLabel}</th>
                <th scope="col">{publicLabel}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">{text("输入", "Input", "إدخال")}</th>
                <td data-price-kind="official">
                  <bdi dir="ltr">
                    {amount(officialTokens?.input_per_million_usd)}
                  </bdi>
                </td>
                <td data-price-kind="public">
                  <bdi dir="ltr">{amount(amounts?.input)}</bdi>
                </td>
              </tr>
              {expanded &&
                (amounts?.cacheRead !== undefined ||
                  officialTokens?.cache_read_per_million_usd !== undefined) && (
                  <tr className="catalog-cache-row">
                    <th scope="row">
                      {text("缓存命中", "Cache read", "قراءة الذاكرة")}
                    </th>
                    <td data-price-kind="official">
                      <bdi dir="ltr">
                        {amount(officialTokens?.cache_read_per_million_usd)}
                      </bdi>
                    </td>
                    <td data-price-kind="public">
                      <bdi dir="ltr">{amount(amounts?.cacheRead)}</bdi>
                    </td>
                  </tr>
                )}
              {expanded &&
                (amounts?.cacheWrite !== undefined ||
                  officialTokens?.cache_write_per_million_usd !==
                    undefined) && (
                  <tr className="catalog-cache-row">
                    <th scope="row">
                      {text("缓存写入", "Cache write", "كتابة الذاكرة")}
                    </th>
                    <td data-price-kind="official">
                      <bdi dir="ltr">
                        {amount(officialTokens?.cache_write_per_million_usd)}
                      </bdi>
                    </td>
                    <td data-price-kind="public">
                      <bdi dir="ltr">{amount(amounts?.cacheWrite)}</bdi>
                    </td>
                  </tr>
                )}
              <tr>
                <th scope="row">{text("输出", "Output", "إخراج")}</th>
                <td data-price-kind="official">
                  <bdi dir="ltr">
                    {amount(officialTokens?.output_per_million_usd)}
                  </bdi>
                </td>
                <td data-price-kind="public">
                  <bdi dir="ltr">{amount(amounts?.output)}</bdi>
                </td>
              </tr>
            </tbody>
          </table>
          {expanded && (
            <span className="catalog-price-table-unit">{tokenUnit}</span>
          )}
          {!reference && (
            <span className="catalog-price-summary-note">
              {text(
                "官价尚未核实",
                "Official rate unverified",
                "السعر الرسمي غير موثق",
              )}
            </span>
          )}
        </>
      ) : (
        <div className="catalog-price-summary-pair">
          <div data-price-kind="official">
            <span className="catalog-price-summary-label">{officialLabel}</span>
            <span className="catalog-price-summary-value">
              {reference ? (
                <bdi dir="ltr">
                  {reference.rate.mode === "tokens"
                    ? `${amount(reference.rate.pricing.input_per_million_usd)} / ${amount(reference.rate.pricing.output_per_million_usd)}`
                    : amount(reference.rate.priceUsd)}
                </bdi>
              ) : (
                "—"
              )}
            </span>
            <span className="catalog-price-summary-note">
              {reference
                ? reference.rate.mode === "tokens"
                  ? text(
                      "输入 / 输出 · ",
                      "Input / output · ",
                      "إدخال / إخراج · ",
                    ) + tokenUnit
                  : unitLabel(reference.rate.unit)
                : text("尚未核实", "Unverified", "غير موثق")}
            </span>
          </div>
          <div data-price-kind="public">
            <span className="catalog-price-summary-label">
              {showPlatformAmount
                ? publicLabel
                : text("平台计费", "Platform pricing", "تسعير المنصة")}
            </span>
            <span className="catalog-price-summary-value">
              {showPlatformAmount ? (
                <bdi dir="ltr">{platformValue}</bdi>
              ) : (
                platformValue
              )}
            </span>
            {showPlatformAmount && info?.unit && (
              <span className="catalog-price-summary-note">{info.unit}</span>
            )}
          </div>
        </div>
      )}
      {plazaQuote && (
        <TimePricingNote
          value={plazaQuote.model.pricing.time_pricing}
          compact
        />
      )}
      {expanded && plazaQuote && (
        <details className="catalog-quote-basis">
          <summary>{text("参考依据", "Price basis", "أساس التسعير")}</summary>
          <p>
            {text(
              `当前分组 ${plazaQuote.group || "—"}；平台价已包含分组倍率。官方参考由平台维护，不同计费方式不作折扣比较。`,
              `Current group: ${plazaQuote.group || "—"}. Platform rates include its multiplier. Official references are maintained by the platform; different billing modes are not compared for discounts.`,
              `المجموعة الحالية: ${plazaQuote.group || "—"}. أسعار المنصة شاملة معاملها. تدير المنصة المراجع الرسمية، ولا تقارن الخصومات بين طرق فوترة مختلفة.`,
            )}
          </p>
        </details>
      )}
    </div>
  );
}
