import { expect, it } from "vitest";
import { emptyModelMetadata } from "../src/lib/model-metadata";
import {
  changeModelTokenInput,
  createModelTokenInputs,
  validModelTokenInputs,
  type ModelTokenField,
} from "../src/lib/model-token-inputs";

it.each<ModelTokenField>(["context_length", "max_input", "max_output"])(
  "retains invalid %s text without replacing the last valid metadata",
  (field) => {
    const row = { ...emptyModelMetadata(), [field]: 128 };
    const draft = { row, tokenInputs: createModelTokenInputs(row) };
    const invalid = changeModelTokenInput(draft, field, "1Kx");
    expect(invalid.tokenInputs[field]).toBe("1Kx");
    expect(invalid.row[field]).toBe(128);
    expect(validModelTokenInputs(invalid.tokenInputs)).toBe(false);
    const corrected = changeModelTokenInput(invalid, field, "1.22M");
    expect(corrected.row[field]).toBe(1279263);
    expect(validModelTokenInputs(corrected.tokenInputs)).toBe(true);
    expect(draft.tokenInputs[field]).toBe("128");
  },
);

it("keeps empty text invalid and initializes each editor from its own metadata", () => {
  const row = emptyModelMetadata();
  const invalid = changeModelTokenInput(
    { row, tokenInputs: createModelTokenInputs(row) },
    "max_input",
    "",
  );
  expect(invalid.tokenInputs.max_input).toBe("");
  expect(validModelTokenInputs(invalid.tokenInputs)).toBe(false);
  expect(createModelTokenInputs(row).max_input).toBe("0");
});

it.each<ModelTokenField>(["context_length", "max_input", "max_output"])(
  "does not clear %s to unknown when a positive input rounds to zero",
  (field) => {
    const row = { ...emptyModelMetadata(), [field]: 128 };
    const invalid = changeModelTokenInput(
      { row, tokenInputs: createModelTokenInputs(row) },
      field,
      "0.0001K",
    );
    expect(invalid.row[field]).toBe(128);
    expect(invalid.tokenInputs[field]).toBe("0.0001K");
    expect(validModelTokenInputs(invalid.tokenInputs)).toBe(false);
    const explicitZero = changeModelTokenInput(invalid, field, "0");
    expect(explicitZero.row[field]).toBe(0);
    expect(validModelTokenInputs(explicitZero.tokenInputs)).toBe(true);
  },
);
