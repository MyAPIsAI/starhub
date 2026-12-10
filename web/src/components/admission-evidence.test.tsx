import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AdmissionEvidence } from "./admission-evidence";
import { readAdmissionEvidence } from "../lib/admission-evidence";

const evidence = {
  schema: 1 as const,
  scope: "account" as const,
  required_nano: "2002",
  available_nano: "2001",
  reserved_nano: "199999",
  captured_at: 1796895384,
};

describe("admission decision evidence", () => {
  it("renders exact historical amounts in every supported language", () => {
    for (const language of ["zh", "en", "ar", "ko"]) {
      const html = renderToStaticMarkup(
        <AdmissionEvidence evidence={evidence} language={language} />,
      );
      expect(html).toContain("$0.000002002");
      expect(html).toContain("$0.000002001");
      expect(html).toContain("<bdi>");
    }
  });
  it("does not invent old or malformed evidence", () => {
    expect(renderToStaticMarkup(<AdmissionEvidence language="en" />)).toBe("");
    for (const value of [
      { ...evidence, required_nano: "NaN" },
      { ...evidence, available_nano: -1 },
      { ...evidence, schema: 2 },
    ]) {
      expect(readAdmissionEvidence(value)).toBeUndefined();
    }
  });
  it("keeps period and lifetime budgets distinct", () => {
    expect(
      renderToStaticMarkup(
        <AdmissionEvidence
          evidence={{ ...evidence, scope: "token_period", period_id: 3 }}
          language="en"
        />,
      ),
    ).toContain("Key period budget");
    expect(
      renderToStaticMarkup(
        <AdmissionEvidence
          evidence={{ ...evidence, scope: "token_lifetime" }}
          language="en"
        />,
      ),
    ).toContain("Key lifetime budget");
  });
});
