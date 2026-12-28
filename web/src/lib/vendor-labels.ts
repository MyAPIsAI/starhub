import type { Language } from "../config/placeholders";

// Localized vendor names keyed by the directory vendor slug. The backend's
// well-known-vendor fallback returns Chinese display names (modelmeta
// vendorPrefixes), so the console maps slugs to per-language labels here
// and falls back to the directory display value for anything else.
const vendorNames: Record<string, [string, string, string, string]> = {
  anthropic: ["Anthropic", "Anthropic", "Anthropic", "Anthropic"],
  openai: ["OpenAI", "OpenAI", "OpenAI", "OpenAI"],
  google: ["Google", "Google", "Google", "Google"],
  deepseek: ["DeepSeek", "DeepSeek", "DeepSeek", "DeepSeek"],
  alibaba: ["阿里巴巴", "Alibaba", "علي بابا", "알리바바"],
  moonshot: ["月之暗面", "Moonshot AI", "Moonshot AI", "문샷 AI"],
  zhipu: ["智谱 AI", "Zhipu AI", "Zhipu AI", "즈푸 AI"],
  baidu: ["百度", "Baidu", "Baidu", "바이두"],
  bytedance: ["字节跳动", "ByteDance", "ByteDance", "바이트댄스"],
  xai: ["xAI", "xAI", "xAI", "xAI"],
  meta: ["Meta", "Meta", "Meta", "Meta"],
  mistral: ["Mistral", "Mistral", "Mistral", "Mistral"],
  cohere: ["Cohere", "Cohere", "Cohere", "Cohere"],
  amazon: ["AWS", "AWS", "AWS", "AWS"],
  microsoft: ["Microsoft", "Microsoft", "Microsoft", "Microsoft"],
  nvidia: ["NVIDIA", "NVIDIA", "NVIDIA", "NVIDIA"],
  minimax: ["MiniMax", "MiniMax", "MiniMax", "MiniMax"],
  stepfun: ["阶跃星辰", "StepFun", "StepFun", "스텝펀"],
  zeroone: ["零一万物", "01.AI", "01.AI", "01.AI"],
  baichuan: ["百川智能", "Baichuan", "Baichuan", "바이촨"],
  stability: ["Stability AI", "Stability AI", "Stability AI", "Stability AI"],
  midjourney: ["Midjourney", "Midjourney", "Midjourney", "Midjourney"],
  kuaishou: ["快手", "Kuaishou", "Kuaishou", "콰이슈"],
};

/**
 * Localized vendor display name. Falls back to the directory display value
 * (and then the slug itself) when the slug has no translation entry.
 */
export function localizedVendorName(
  slug: string | null | undefined,
  fallback: string | null | undefined,
  lang: Language,
): string {
  const normalized = slug?.trim().toLowerCase() ?? "";
  const key =
    normalized === "z.ai" || normalized === "zai"
      ? "zhipu"
      : ["byte dance", "字节跳动", "豆包", "doubao"].includes(normalized)
        ? "bytedance"
        : normalized;
  const entry = Object.hasOwn(vendorNames, key) ? vendorNames[key] : undefined;
  if (entry) {
    return lang === "zh"
      ? entry[0]
      : lang === "ar"
        ? entry[2]
        : lang === "ko"
          ? entry[3]
          : entry[1];
  }
  return (fallback || slug || "").trim();
}
