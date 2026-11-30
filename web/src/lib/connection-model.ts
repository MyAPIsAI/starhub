import type { PreviewKey } from "./product-preview";
import type { TokenChoices } from "./api/token-choices";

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
