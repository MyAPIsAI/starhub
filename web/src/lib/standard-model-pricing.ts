import {
  ownPrice,
  serverOutputUnitPrice,
  serverPricingMode,
  type ServerPricing,
} from "./server-pricing";
import { parseVideoExpression, videoPolicyFormValid } from "./video-pricing";

export interface StandardPricingSummary {
  kind:
    | "unknown"
    | "unpriced"
    | "auto"
    | "token"
    | "request"
    | "unit"
    | "expression"
    | "matrix";
  input?: string;
  output?: string;
  inputNotBilled?: boolean;
  outputNotBilled?: boolean;
  price?: string;
  cacheRatio?: number;
  expression?: string;
  unit?: ReturnType<typeof parseVideoExpression>;
  matrix?: Record<"priced" | "free" | "unpriced" | "disabled", number>;
}

export function summarizeStandardPricing(
  state: ServerPricing | undefined,
  model: string,
): StandardPricingSummary {
  if (!state) return { kind: "unknown" };
  if (["myapis-auto", "veyra-auto"].includes(model)) return { kind: "auto" };
  const policy = state.videoPolicies?.[model];
  if (policy) {
    if (!videoPolicyFormValid(policy)) return { kind: "unknown" };
    if (policy.mode === "per_request")
      return { kind: "request", price: policy.per_request_usd };
    if (policy.mode === "per_token")
      return {
        kind: "token",
        input: policy.input_per_m,
        output: policy.output_per_m,
        inputNotBilled: policy.input_per_m === undefined,
        outputNotBilled: policy.output_per_m === undefined,
      };
    if (policy.schema === 2 && policy.matrix) {
      const counts = { priced: 0, free: 0, unpriced: 0, disabled: 0 };
      for (const row of policy.matrix.rows) counts[row.status]++;
      return { kind: "matrix", matrix: counts };
    }
    const unit = parseVideoExpression(policy.expression ?? "");
    return unit
      ? { kind: "unit", unit }
      : { kind: "expression", expression: policy.expression };
  }
  const mode = serverPricingMode(state, model);
  if (mode === "expression")
    return {
      kind: "expression",
      expression: ownPrice(state.expressions, model),
    };
  if (mode === "per_request")
    return {
      kind: "request",
      price: serverOutputUnitPrice(ownPrice(state.perRequest, model), 1),
    };
  const input = ownPrice(state.input, model);
  const output = ownPrice(state.completion, model);
  if (input === undefined && output === undefined) return { kind: "unpriced" };
  return {
    kind: "token",
    input: serverOutputUnitPrice(input, 1),
    output: serverOutputUnitPrice(input, output),
    ...(Number.isFinite(state.cache) ? { cacheRatio: state.cache } : {}),
  };
}

// Preserve small and large configured decimal prices without rounding to cents.
export function formatStandardPrice(value: string | undefined): string {
  if (value === undefined || !/^\d+(?:\.\d+)?$/.test(value)) return "—";
  const [whole, fraction = ""] = value.split(".");
  return `$${BigInt(whole).toLocaleString("en-US")}.${fraction.replace(/0+$/, "").padEnd(2, "0")}`;
}
