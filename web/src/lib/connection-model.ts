import type { PreviewKey } from "./product-preview";
import type { TokenChoices } from "./api/token-choices";

export function connectionResponsesIssue(
  key: Pick<PreviewKey, "tier" | "modelAccess" | "allowedModels">,
  model: string,
  choices: TokenChoices | undefined,
) {
  const authorized = choices?.choices.filter(
    (choice) =>
      choice.group === key.tier &&
      (!model || choice.model === model) &&
      (key.modelAccess === "all" || key.allowedModels?.includes(choice.model)),
  );
  if (authorized?.some((choice) => choice.protocols.includes("Responses")))
    return undefined;
  if (authorized?.some((choice) => choice.responses_status === "unverified"))
    return "unverified";
  if (authorized?.some((choice) => choice.responses_status === "unsupported"))
    return "unsupported";
  return undefined;
}

export function connectionModelIssue(
  key: Pick<PreviewKey, "tier" | "modelAccess" | "allowedModels"> | undefined,
  model: string,
  protocol: string | undefined | null,
  choices: TokenChoices | undefined,
) {
  if (!choices) return "unconfirmed";
  if (!key) return "missing_key";
  if (key.modelAccess !== "all" && !key.allowedModels?.includes(model))
    return "unauthorized";
  const available = choices.choices.filter(
    (choice) => choice.group === key.tier && choice.model === model,
  );
  if (!available.length) return "unavailable";
  if (
    protocol &&
    !available.some((choice) => choice.protocols.includes(protocol))
  )
    return "protocol";
  return null;
}
