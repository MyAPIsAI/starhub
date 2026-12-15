import type { Language } from "../config/placeholders";

export type LocalizedText = Partial<Record<Language, string>>;

export const translationLanguages = [
  ["zh", "中文"],
  ["en", "English"],
  ["ar", "العربية"],
  ["ko", "한국어"],
] as const;

export function isLocalizedText(value: unknown): value is LocalizedText {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([language, text]) =>
        translationLanguages.some(([key]) => key === language) &&
        typeof text === "string",
    )
  );
}
