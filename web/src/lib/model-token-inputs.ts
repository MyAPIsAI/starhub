import type { ModelMeta } from "./api/plaza-meta";
import { parseTokenCount } from "./token-count";

export type ModelTokenField = "context_length" | "max_input" | "max_output";
export type ModelTokenInputs = Record<ModelTokenField, string>;
export type ModelTokenDraft = {
  row: ModelMeta;
  tokenInputs: ModelTokenInputs;
};

export function createModelTokenInputs(row: ModelMeta): ModelTokenInputs {
  return {
    context_length: String(row.context_length),
    max_input: String(row.max_input ?? 0),
    max_output: String(row.max_output),
  };
}

export function validModelTokenInputs(inputs: ModelTokenInputs): boolean {
  return Object.values(inputs).every((text) =>
    Number.isSafeInteger(parseTokenCount(text)),
  );
}

export function changeModelTokenInput(
  draft: ModelTokenDraft,
  field: ModelTokenField,
  text: string,
): ModelTokenDraft {
  const parsed = parseTokenCount(text);
  return {
    tokenInputs: { ...draft.tokenInputs, [field]: text },
    row: Number.isSafeInteger(parsed)
      ? { ...draft.row, [field]: parsed }
      : draft.row,
  };
}
