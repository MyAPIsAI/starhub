import type { Language } from "../config/placeholders";
import type { PlazaPricing, PlazaRow } from "./api/plaza";
import { plazaAmount } from "./plaza-pricing";

export const MAX_MODEL_FAVORITES = 50;
export const MAX_MODEL_COMPARISON = 4;
export const plazaText =
  (language: Language) => (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
export const favoriteStorageKey = (account: string) =>
  `veyra-plaza-favorites-v1:${encodeURIComponent(account)}`;
export function validFavoriteID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    new TextEncoder().encode(value).length <= 128
  );
}
export function readModelFavorites(raw: string | null): string[] {
  if (!raw || raw.length > 32768) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter(validFavoriteID))].slice(
      0,
      MAX_MODEL_FAVORITES,
    );
  } catch {
    return [];
  }
}
export function toggleModelFavorite(
  ids: readonly string[],
  id: string,
): string[] | null {
  if (!validFavoriteID(id)) return null;
  if (ids.includes(id)) return ids.filter((value) => value !== id);
  return ids.length < MAX_MODEL_FAVORITES ? [...ids, id] : null;
}
export function workspacePage(value: string | null): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000_000
    ? page
    : 1;
}
export function modelTypeLabel(
  type: string | undefined,
  lang: Language,
): string {
  const text = plazaText(lang);
  return (
    {
      text: text("文本对话", "Text chat", "محادثة نصية"),
      image: text("图像生成", "Image generation", "توليد الصور"),
      video: text("视频生成", "Video generation", "توليد الفيديو"),
      audio: text("音频", "Audio", "صوت"),
      embedding: text("向量化", "Embedding", "تضمين"),
      rerank: text("重排", "Rerank", "إعادة الترتيب"),
    }[type ?? ""] ?? text("类型未确认", "Type unconfirmed", "النوع غير مؤكد")
  );
}
export function modalityLabel(type: string, lang: Language): string {
  const text = plazaText(lang);
  return (
    {
      text: text("文本", "Text", "نص"),
      image: text("图像", "Image", "صورة"),
      audio: text("音频", "Audio", "صوت"),
      video: text("视频", "Video", "فيديو"),
      unknown: text("未确认", "Unconfirmed", "غير مؤكد"),
    }[type] ?? type
  );
}
export function compactPlazaRate(value: number | null | undefined): string {
  if (plazaAmount(value) === undefined) return "—";
  if (value! > 0 && value! < 1e-12) return "<$0.000000000001";
  return (
    "$" +
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 12,
    }).format(value!)
  );
}
export type WorkspaceQuote =
  | {
      kind: "platform" | "reference";
      mode: "tokens";
      input: number | null;
      output: number | null;
    }
  | { kind: "platform" | "reference"; mode: "request"; amount: number | null }
  | { kind: "platform"; mode: "conditional" }
  | { kind: "unavailable"; mode: "unknown" };
export function workspaceQuote(
  row: Pick<PlazaRow, "pricing" | "is_available">,
): WorkspaceQuote {
  const p: PlazaPricing = row.pricing;
  if (p.currency !== "USD") return { kind: "unavailable", mode: "unknown" };
  if (row.is_available) {
    if (
      p.mode === "per_token" &&
      (plazaAmount(p.input_per_m) !== undefined ||
        plazaAmount(p.output_per_m) !== undefined)
    )
      return {
        kind: "platform",
        mode: "tokens",
        input: p.input_per_m,
        output: p.output_per_m,
      };
    if (p.mode === "per_request" && plazaAmount(p.per_request) !== undefined)
      return { kind: "platform", mode: "request", amount: p.per_request };
    if (p.mode === "tiered") return { kind: "platform", mode: "conditional" };
  }
  if (
    plazaAmount(p.official_input_per_m) !== undefined ||
    plazaAmount(p.official_output_per_m) !== undefined
  )
    return {
      kind: "reference",
      mode: "tokens",
      input: p.official_input_per_m,
      output: p.official_output_per_m,
    };
  if (plazaAmount(p.official_per_request) !== undefined)
    return {
      kind: "reference",
      mode: "request",
      amount: p.official_per_request,
    };
  return { kind: "unavailable", mode: "unknown" };
}
