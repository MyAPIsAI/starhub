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
  schema: 1 | 2;
  revision: number;
  mode: VideoBillingMode;
  currency: "USD";
  per_request_usd?: string;
  input_per_m?: string;
  output_per_m?: string;
  expression?: string;
  engine?: "decimal-v1" | "task-matrix-v2";
  matrix?: VideoMatrix;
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
  expressionFormats?: Partial<Record<"numeric" | "matrix", VideoPolicy>>;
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
      (![1, 2].includes(value.policy?.schema) ||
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
  if (policy.schema === 2) {
    if (
      policy.mode !== "expression" ||
      policy.engine !== "task-matrix-v2" ||
      !amount(policy.max_charge_usd)
    )
      return false;
    if (policy.matrix) return validVideoMatrix(policy.matrix);
    return false;
  }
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

export const videoResolutions = ["480p", "720p", "1080p", "4k"] as const;
export const videoInputs = ["none", "video"] as const;
export type MatrixRowStatus = "priced" | "free" | "disabled" | "unpriced";
export interface VideoMatrixRow {
  resolution: string;
  video_input: string;
  label: string;
  status: MatrixRowStatus;
  unit_prices: Record<string, string>;
  base_usd: string;
}
export interface VideoMatrix {
  resolutions: string[];
  video_inputs: string[];
  token_source: "completion_tokens";
  rows: VideoMatrixRow[];
}
export function newVideoMatrixPolicy(base: VideoPolicy): VideoPolicy {
  return {
    schema: 2,
    revision: base.revision,
    mode: "expression",
    engine: "task-matrix-v2",
    currency: "USD",
    duration_source: base.duration_source,
    max_seconds: base.max_seconds,
    max_outputs: 1,
    max_charge_usd: base.max_charge_usd ?? "",
    usage_wait_seconds: base.usage_wait_seconds,
    on_failure: base.on_failure,
    on_cancel: base.on_cancel,
    expression: "",
    matrix: {
      resolutions: [...videoResolutions],
      video_inputs: [...videoInputs],
      token_source: "completion_tokens",
      rows: videoResolutions.flatMap((resolution) =>
        videoInputs.map((video_input) => ({
          resolution,
          video_input,
          label: `${resolution}-${video_input}`,
          status: "unpriced" as const,
          unit_prices: { tokens: "" },
          base_usd: "0",
        })),
      ),
    },
  };
}
export function validVideoMatrix(matrix: VideoMatrix): boolean {
  const amount = (raw: string) => /^(0|[1-9][0-9]*)(\.[0-9]{1,9})?$/.test(raw);
  if (
    matrix.token_source !== "completion_tokens" ||
    matrix.resolutions.length < 1 ||
    matrix.resolutions.length > 4 ||
    matrix.video_inputs.length < 1 ||
    matrix.video_inputs.length > 2 ||
    matrix.rows.length !==
      matrix.resolutions.length * matrix.video_inputs.length
  )
    return false;
  const keys = new Set<string>(),
    labels = new Set<string>();
  for (const row of matrix.rows) {
    const key = `${row.resolution}/${row.video_input}`;
    if (
      keys.has(key) ||
      labels.has(row.label) ||
      !row.label.trim() ||
      !matrix.resolutions.includes(row.resolution) ||
      !matrix.video_inputs.includes(row.video_input)
    )
      return false;
    keys.add(key);
    labels.add(row.label);
    if (!["priced", "free", "disabled", "unpriced"].includes(row.status))
      return false;
    const values = [row.base_usd, ...Object.values(row.unit_prices)];
    if (
      values.some(
        (raw) =>
          !amount(raw) &&
          !(["disabled", "unpriced"].includes(row.status) && raw === ""),
      )
    )
      return false;
    const positive = values.some((raw) => amount(raw) && /[1-9]/.test(raw));
    if (
      (row.status === "priced" && !positive) ||
      (row.status === "free" && positive)
    )
      return false;
  }
  return true;
}

// This is a display serializer; the server validates and compiles every publish.
export function videoMatrixExpression(matrix: VideoMatrix): string {
  const positive = (raw: string) =>
    /^(0|[1-9][0-9]*)(\.[0-9]{1,9})?$/.test(raw) && /[1-9]/.test(raw);
  return (
    matrix.rows
      .map((row) => {
        const condition = `u("resolution") == ${JSON.stringify(row.resolution)} && u("video_input") == ${JSON.stringify(row.video_input)}`;
        let call: string;
        if (row.status === "free") call = `free(${JSON.stringify(row.label)})`;
        else if (row.status === "disabled" || row.status === "unpriced")
          call = `deny(${JSON.stringify(row.label)}, ${JSON.stringify(row.status)})`;
        else {
          const terms = ["tokens", "input_images"]
            .filter((field) => positive(row.unit_prices[field] ?? ""))
            .map(
              (field) =>
                `u(${JSON.stringify(field)}) * ${row.unit_prices[field]}${field === "tokens" ? " / 1000000" : ""}`,
            );
          if (positive(row.base_usd)) terms.push(row.base_usd);
          call = `tier(${JSON.stringify(row.label)}, ${terms.length ? terms.join(" + ") : "0"})`;
        }
        return `${condition} ? ${call}`;
      })
      .join(" : ") + " : reject()"
  );
}
