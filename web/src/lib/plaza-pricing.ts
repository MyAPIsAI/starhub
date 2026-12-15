import type { Language } from "../config/placeholders";
import type { ModelPricing } from "../config/models";
import type { PlazaDirectoryModel, PlazaPricing } from "./api/plaza";
import type { PublicCatalogPrice } from "./catalog-public-pricing";

export type PlazaQuote = { model: PlazaDirectoryModel; group: string };

// Distinct copy for each directory unavailable_reason so browse cards can
// tell "no channel covers the model" apart from "pricing is not configured"
// instead of showing one generic hint for every cause.
const unavailableCopy: Record<
  string,
  { status: [string, string, string]; detail: [string, string, string] }
> = {
  channel_missing: {
    status: ["暂不可用", "Unavailable", "غير متاح"],
    detail: [
      "当前分组没有启用渠道覆盖该模型，暂不可调用。",
      "No enabled channel covers this model in the current group; requests are unavailable.",
      "لا توجد قناة مفعّلة تغطي هذا النموذج في المجموعة الحالية؛ الطلبات غير متاحة حاليًا.",
    ],
  },
  pricing_not_configured: {
    status: ["待定价", "Awaiting pricing", "بانتظار التسعير"],
    detail: [
      "尚未配置平台价格，暂不可调用。",
      "Platform pricing is not configured; requests are unavailable.",
      "لم يتم ضبط سعر المنصة؛ الطلبات غير متاحة حاليًا.",
    ],
  },
  group_not_enabled: {
    status: ["暂不可用", "Unavailable", "غير متاح"],
    detail: [
      "当前分组未启用该模型。",
      "The model is not enabled for the current group.",
      "النموذج غير مفعّل للمجموعة الحالية.",
    ],
  },
  group_not_configured: {
    status: ["暂不可用", "Unavailable", "غير متاح"],
    detail: [
      "平台尚未配置该分组。",
      "The group is not configured on the platform.",
      "المجموعة غير مهيأة على المنصة.",
    ],
  },
  group_not_allowed: {
    status: ["暂不可用", "Unavailable", "غير متاح"],
    detail: [
      "当前账号无权使用该分组。",
      "The current account cannot use this group.",
      "لا يمكن للحساب الحالي استخدام هذه المجموعة.",
    ],
  },
  video_metering_unavailable: {
    status: ["暂不可用", "Unavailable", "غير متاح"],
    detail: [
      "视频计费渠道未就绪，暂不可调用。",
      "Video metering channels are not ready; requests are unavailable.",
      "قنوات قياس الفيديو غير جاهزة؛ الطلبات غير متاحة حاليًا.",
    ],
  },
};

// Returns the localized {status, detail} pair for a directory
// unavailable_reason, or null when the reason is absent or unrecognized.
export function plazaUnavailableCopy(
  reason: string | null | undefined,
  lang: Language,
): { status: string; detail: string } | null {
  if (!reason) return null;
  const copy = unavailableCopy[reason];
  if (!copy) return null;
  const pick = (values: [string, string, string]) =>
    lang === "zh" ? values[0] : lang === "ar" ? values[2] : values[1];
  return { status: pick(copy.status), detail: pick(copy.detail) };
}

export function plazaAmount(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? String(value)
    : undefined;
}

export function plazaAmounts(pricing: PlazaPricing) {
  return {
    input: plazaAmount(pricing.input_per_m),
    output: plazaAmount(pricing.output_per_m),
    cacheRead: plazaAmount(pricing.cache_read_per_m),
    cacheWrite: plazaAmount(pricing.cache_write_per_m),
    perRequest: plazaAmount(pricing.per_request),
  };
}

export function plazaOfficialReference(pricing: PlazaPricing) {
  const tokens: Partial<ModelPricing> = {
    input_per_million_usd: plazaAmount(pricing.official_input_per_m),
    output_per_million_usd: plazaAmount(pricing.official_output_per_m),
    cache_read_per_million_usd: plazaAmount(pricing.official_cache_read_per_m),
    cache_write_per_million_usd: plazaAmount(
      pricing.official_cache_write_per_m,
    ),
  };
  const perRequest = plazaAmount(pricing.official_per_request);
  if (pricing.mode === "per_request" && perRequest !== undefined)
    return {
      status: "current" as const,
      rate: {
        mode: "unit" as const,
        unit: "request" as const,
        priceUsd: perRequest,
      },
    };
  if (Object.values(tokens).some((value) => value !== undefined))
    return {
      status: "current" as const,
      rate: { mode: "tokens" as const, pricing: tokens },
    };
  return null;
}

export function describePlazaPrice(
  pricing: PlazaPricing,
  lang: Language,
  unavailableReason?: string | null,
) {
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const amounts = plazaAmounts(pricing);
  if (pricing.mode === "unpriced") {
    // Prefer the directory's explicit reason: it distinguishes missing
    // channels from missing pricing and other group-level causes.
    const copy = plazaUnavailableCopy(unavailableReason, lang);
    return {
      mode:
        copy?.status ?? text("待定价", "Awaiting pricing", "بانتظار التسعير"),
      value: "—",
      unit: "",
      hasAmount: false,
      details:
        copy?.detail ??
        text(
          "尚未配置平台价格，暂不可调用。",
          "Platform pricing is not configured; requests are unavailable.",
          "لم يتم ضبط سعر المنصة؛ الطلبات غير متاحة حاليًا.",
        ),
    };
  }
  const token = pricing.mode === "per_token";
  const request = pricing.mode === "per_request";
  const video = pricing.video_policy;
  const outputOnly =
    !!video &&
    token &&
    amounts.input === undefined &&
    amounts.output !== undefined;
  const inputOnly =
    !!video &&
    token &&
    amounts.output === undefined &&
    amounts.input !== undefined;
  const hasAmount = token
    ? amounts.input !== undefined || amounts.output !== undefined
    : request && amounts.perRequest !== undefined;
  return {
    mode: token
      ? text("按词元计价", "Token pricing", "تسعير الرموز")
      : request
        ? video
          ? text("按任务计价", "Per task", "لكل مهمة")
          : text("按次计价", "Per request", "لكل طلب")
        : text("条件计价", "Conditional pricing", "تسعير مشروط"),
    value: token
      ? outputOnly
        ? `$${amounts.output}`
        : inputOnly
          ? `$${amounts.input}`
          : `${amounts.input === undefined ? "—" : `$${amounts.input}`} / ${amounts.output === undefined ? "—" : `$${amounts.output}`}`
      : request
        ? amounts.perRequest === undefined
          ? "—"
          : `$${amounts.perRequest}`
        : text("按用量计价", "Usage-based pricing", "حسب الاستخدام"),
    unit: token
      ? outputOnly
        ? text(
            "输出 · 美元 / 百万词元",
            "Output · USD / million tokens",
            "إخراج · دولار / مليون رمز",
          )
        : inputOnly
          ? text(
              "输入 · 美元 / 百万词元",
              "Input · USD / million tokens",
              "إدخال · دولار / مليون رمز",
            )
          : text(
              "输入 / 输出 · 美元 / 百万词元",
              "Input / output · USD / million tokens",
              "إدخال / إخراج · دولار / مليون رمز",
            )
      : request
        ? video
          ? text("美元 / 任务", "USD / task", "دولار / مهمة")
          : text("美元 / 次", "USD / request", "دولار / طلب")
        : "",
    hasAmount,
    details:
      !token && !request
        ? video?.schema === 2 && video.matrix
          ? text(
              `${video.matrix.rows.length} 个组合档位，按分辨率与输入视频计价。`,
              `${video.matrix.rows.length} pricing combinations by resolution and video input.`,
              `${video.matrix.rows.length} تركيبات تسعير حسب الدقة والفيديو المرجعي.`,
            )
          : video && pricing.expression
            ? pricing.expression
            : text(
                "按实际条件计算，基础倍率不是固定报价。",
                "Calculated from request conditions; the base ratio is not a fixed quote.",
                "تحسب وفق شروط الطلب؛ المعامل الأساسي ليس سعرًا ثابتًا.",
              )
        : pricing.explicit
          ? text(
              "后端报价，已包含分组倍率。",
              "Backend quote, including the group multiplier.",
              "سعر الخادم شامل معامل المجموعة.",
            )
          : text(
              "尚未单独配置，使用后端默认报价；已包含分组倍率。",
              "No explicit rate; using the backend default, including the group multiplier.",
              "لا يوجد سعر مستقل؛ يستخدم السعر الافتراضي شامل معامل المجموعة.",
            ),
  };
}

export function plazaCatalogOffer({
  model,
  group,
}: PlazaQuote): PublicCatalogPrice {
  const amounts = plazaAmounts(model.pricing);
  const ready =
    model.pricing.mode === "tiered" ||
    (model.pricing.mode === "per_token"
      ? amounts.input !== undefined || amounts.output !== undefined
      : model.pricing.mode === "per_request" &&
        amounts.perRequest !== undefined);
  return {
    status:
      model.pricing.mode === "unpriced"
        ? "unpriced"
        : ready
          ? "ready"
          : "quote-error",
    mode:
      model.pricing.mode === "unpriced"
        ? null
        : model.pricing.mode === "per_token"
          ? "tokens"
          : model.pricing.mode === "per_request"
            ? "unit"
            : "expression",
    groupId: null,
    groupName: group,
    price: null,
    quotedAt: "",
    publicGroupCount: 0,
    quotedGroupCount: 0,
    comparison: "example-total",
    errors: [],
  };
}
