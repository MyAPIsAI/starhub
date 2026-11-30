import { describe, expect, it } from "vitest";
import { connectionModelIssue } from "./connection-model";
import type { PreviewKey } from "./product-preview";
import type { TokenChoices } from "./api/token-choices";
const key = {
  tier: "default",
  modelAccess: "custom",
  allowedModels: ["glm"],
} as Pick<PreviewKey, "tier" | "modelAccess" | "allowedModels">;
const choices = {
  choices: [{ group: "default", model: "glm", protocols: ["OpenAI"] }],
} as TokenChoices;
describe("connection model diagnostics", () => {
  it("separates allowlist rejection from protocol incompatibility", () => {
    expect(connectionModelIssue(key, "other", "Responses", choices)).toBe(
      "unauthorized",
    );
    expect(connectionModelIssue(key, "glm", "Responses", choices)).toBe(
      "protocol",
    );
    expect(connectionModelIssue(key, "glm", "OpenAI", choices)).toBeNull();
  });
  it("requires channel coverage in the same group", () => {
    expect(
      connectionModelIssue(
        { ...key, tier: "private" },
        "glm",
        "OpenAI",
        choices,
      ),
    ).toBe("unavailable");
  });
  it("does not report missing data as missing permission", () => {
    expect(connectionModelIssue(key, "glm", "OpenAI", undefined)).toBe(
      "unconfirmed",
    );
    expect(connectionModelIssue(undefined, "glm", "OpenAI", choices)).toBe(
      "missing_key",
    );
  });
});
