export type VideoBillingMode = "per_token" | "per_request" | "expression";
export interface VideoExpressionTemplate {
  kind: "seconds" | "count" | "resolution" | "fixed_seconds";
  prices: string[];
  threshold?: string;
}
export function parseVideoExpression(
  expression: string,
): VideoExpressionTemplate | null {
  let match = expression.match(/^total_output_seconds \* ([0-9.]*)$/);
  if (match) return { kind: "seconds", prices: [match[1]] };
  match = expression.match(/^output_count \* ([0-9.]*)$/);
  if (match) return { kind: "count", prices: [match[1]] };
  match = expression.match(
    /^height <= (\d*) \? total_output_seconds \* ([0-9.]*) : total_output_seconds \* ([0-9.]*)$/,
  );
  if (match)
    return {
      kind: "resolution",
      threshold: match[1],
      prices: [match[2], match[3]],
    };
  match = expression.match(/^([0-9.]*) \+ total_output_seconds \* ([0-9.]*)$/);
  return match ? { kind: "fixed_seconds", prices: [match[1], match[2]] } : null;
}
export function buildVideoExpression(
  template: VideoExpressionTemplate,
): string {
  if (template.kind === "seconds")
    return `total_output_seconds * ${template.prices[0]}`;
  if (template.kind === "count") return `output_count * ${template.prices[0]}`;
  if (template.kind === "resolution")
    return `height <= ${template.threshold} ? total_output_seconds * ${template.prices[0]} : total_output_seconds * ${template.prices[1]}`;
  return `${template.prices[0]} + total_output_seconds * ${template.prices[1]}`;
}
export interface VideoPolicy {
  schema: 1;
  revision: number;
  mode: VideoBillingMode;
  currency: "USD";
  per_request_usd?: string;
  input_per_m?: string;
  output_per_m?: string;
  expression?: string;
  engine?: "decimal-v1";
  max_charge_usd?: string;
  duration_source: "request" | "upstream";
  max_seconds: number;
  max_outputs: 1;
  usage_wait_seconds: number;
  on_failure: "refund" | "usage";
  on_cancel: "refund" | "usage";
}
export interface VideoPolicyState {
  model: string;
  version: number;
  loaded_version: number;
  policy: VideoPolicy | null;
  eligible: boolean;
  history: {
    version: number;
    created_at: number;
    policy: VideoPolicy | null;
  }[];
}
export interface VideoPricingDraft {
  scope: string;
  version: number;
  policy: VideoPolicy;
  original: VideoPolicy | null;
  modes: Partial<Record<VideoBillingMode, VideoPolicy>>;
  facts: Record<string, string>;
  group: string;
  status: "succeeded" | "failed" | "cancelled";
  removeTokenSchedule: boolean;
  rollbackVersion?: number;
}
export interface VideoPricingAction {
  dirty: boolean;
  pending: boolean;
  enabled: boolean;
  label: string;
  expanded: boolean;
}
export const emptyVideoAction: VideoPricingAction = {
  dirty: false,
  pending: false,
  enabled: false,
  label: "",
  expanded: false,
};
export function newVideoPolicy(
  mode: VideoBillingMode = "per_request",
): VideoPolicy {
  const common = {
    schema: 1 as const,
    revision: 0,
    currency: "USD" as const,
    duration_source: "request" as const,
    max_seconds: 60,
    max_outputs: 1 as const,
    usage_wait_seconds: 3600,
    on_failure: "refund" as const,
    on_cancel: "refund" as const,
  };
  return mode === "per_request"
    ? { ...common, mode, per_request_usd: "" }
    : mode === "per_token"
      ? { ...common, mode, output_per_m: "", max_charge_usd: "" }
      : {
          ...common,
          mode,
          engine: "decimal-v1",
          expression: "total_output_seconds * 0.05",
          max_charge_usd: "",
        };
}
export function readVideoPolicyState(
  value: VideoPolicyState,
  model: string,
): VideoPolicyState {
  if (
    !value ||
    value.model !== model ||
    !Number.isSafeInteger(value.version) ||
    value.version < 0 ||
    !Number.isSafeInteger(value.loaded_version) ||
    typeof value.eligible !== "boolean" ||
    !Array.isArray(value.history) ||
    (value.policy !== null &&
      (value.policy?.schema !== 1 ||
        !["per_token", "per_request", "expression"].includes(
          value.policy.mode,
        )))
  )
    throw Error("Unsupported video-pricing response");
  return value;
}
export function videoPolicyDraftDirty(
  draft: VideoPricingDraft | null,
): boolean {
  return (
    !!draft &&
    (draft.rollbackVersion !== undefined ||
      JSON.stringify(draft.policy) !==
        JSON.stringify(draft.original ?? newVideoPolicy()))
  );
}
export function videoPolicyFormValid(policy: VideoPolicy): boolean {
  const amount = (raw: string | undefined) =>
    !!raw && /^(0|[1-9][0-9]*)(\.[0-9]{1,9})?$/.test(raw);
  if (
    !Number.isSafeInteger(policy.max_seconds) ||
    policy.max_seconds < 1 ||
    policy.max_seconds > 60 ||
    !Number.isSafeInteger(policy.usage_wait_seconds) ||
    policy.usage_wait_seconds < 60 ||
    policy.usage_wait_seconds > 86400
  )
    return false;
  if (policy.max_charge_usd !== undefined && !amount(policy.max_charge_usd))
    return false;
  if (policy.mode === "per_request") return amount(policy.per_request_usd);
  if (!amount(policy.max_charge_usd)) return false;
  if (policy.mode === "per_token")
    return (
      (policy.input_per_m !== undefined || policy.output_per_m !== undefined) &&
      [policy.input_per_m, policy.output_per_m].every(
        (raw) => raw === undefined || amount(raw),
      )
    );
  const template = parseVideoExpression(policy.expression ?? "");
  if (
    template &&
    (!template.prices.every(amount) ||
      (template.kind === "resolution" &&
        (!template.threshold ||
          Number(template.threshold) < 1 ||
          Number(template.threshold) > 16384)))
  )
    return false;
  return (
    !!policy.expression?.trim() &&
    new TextEncoder().encode(policy.expression).length <= 512
  );
}
