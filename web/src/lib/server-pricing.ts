import type { VideoPolicy } from "./video-pricing";
import { multiplyDecimalPrice } from "../config/models";

export function serverOutputUnitPrice(
  input: number | string | undefined,
  completion: number | string | undefined,
): string | undefined {
  if (
    input === undefined ||
    completion === undefined ||
    !validServerRatio(String(input)) ||
    !validServerRatio(String(completion))
  )
    return undefined;
  const plain = (value: number | string) => {
    const [mantissa, exponent = "0"] = Number(value).toString().split("e");
    const [whole, fraction = ""] = mantissa.split(".");
    const digits = whole + fraction;
    const point = whole.length + Number(exponent);
    return point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? digits + "0".repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  };
  return multiplyDecimalPrice(plain(input), plain(completion));
}

export function completionRatioForOutputPrice(
  input: string,
  output: string,
): string {
  if (!validServerRatio(input) || !validServerRatio(output)) return "";
  if (Number(input) === 0) return Number(output) === 0 ? "0" : "";
  const ratio = String(Number(output) / Number(input));
  return validServerRatio(ratio) ? ratio : "";
}

export const pricingKeys = [
  "model_ratio",
  "completion_ratio",
  "model_price",
  "model_price_expr",
  "cache_ratio",
  "audio_ratio",
] as const;
export type PricingKey = (typeof pricingKeys)[number];
export type PricingOption = { key: PricingKey; value: string };
export interface ServerPricing {
  videoPolicies?: Record<string, VideoPolicy>;
  version: number;
  loaded_version: number;
  atomic_batch: true;
  options: PricingOption[];
  input: Record<string, number>;
  completion: Record<string, number>;
  perRequest: Record<string, number>;
  expressions: Record<string, string>;
  cache: number;
  audio: number;
}
const version = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function map(
  value: unknown,
  expressions = false,
): Record<string, number | string> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid pricing map");
  const entries = Object.entries(value);
  if (
    entries.some(
      ([key, entry]) =>
        !key.trim() ||
        (expressions
          ? typeof entry !== "string"
          : typeof entry !== "number" ||
            !Number.isFinite(entry) ||
            entry < 0 ||
            entry > 1e9),
    )
  )
    throw Error("Invalid pricing map");
  return Object.fromEntries(entries);
}
export function readServerPricing(value: unknown): ServerPricing {
  if (!value || typeof value !== "object")
    throw Error("Invalid server pricing");
  const state = value as Record<string, unknown>;
  if (
    !version(state.version) ||
    !version(state.loaded_version) ||
    state.atomic_batch !== true ||
    !Array.isArray(state.options) ||
    state.options.length !== pricingKeys.length
  )
    throw Error("Unsupported server pricing");
  const options = state.options.map((value) => {
    if (!value || typeof value !== "object")
      throw Error("Invalid pricing option");
    const item = value as Record<string, unknown>;
    if (
      !pricingKeys.includes(item.key as PricingKey) ||
      typeof item.value !== "string"
    )
      throw Error("Invalid pricing option");
    return { key: item.key as PricingKey, value: item.value };
  });
  if (new Set(options.map((o) => o.key)).size !== pricingKeys.length)
    throw Error("Duplicate pricing option");
  const parsed = Object.fromEntries(
    options.map((o) => [o.key, JSON.parse(o.value) as unknown]),
  );
  for (const key of ["cache_ratio", "audio_ratio"]) {
    const rate = parsed[key];
    if (
      typeof rate !== "number" ||
      !Number.isFinite(rate) ||
      rate < 0 ||
      rate > 1000
    )
      throw Error("Invalid detail ratio");
  }
  let videoPolicies: Record<string, VideoPolicy> | undefined;
  if (state.video_policies !== undefined) {
    if (
      !state.video_policies ||
      typeof state.video_policies !== "object" ||
      Array.isArray(state.video_policies)
    )
      throw Error("Invalid video pricing map");
    videoPolicies = Object.create(null) as Record<string, VideoPolicy>;
    for (const [id, value] of Object.entries(state.video_policies)) {
      const policy = value as VideoPolicy | null;
      if (
        !id.trim() ||
        !policy ||
        typeof policy !== "object" ||
        Array.isArray(policy) ||
        ![1, 2].includes(policy.schema) ||
        !["per_token", "per_request", "expression"].includes(policy.mode) ||
        policy.currency !== "USD"
      )
        throw Error("Invalid video pricing policy");
      videoPolicies[id] = policy;
    }
  }
  return {
    ...(videoPolicies === undefined ? {} : { videoPolicies }),
    version: state.version,
    loaded_version: state.loaded_version,
    atomic_batch: true,
    options,
    input: map(parsed.model_ratio) as Record<string, number>,
    completion: map(parsed.completion_ratio) as Record<string, number>,
    perRequest: map(parsed.model_price) as Record<string, number>,
    expressions: map(parsed.model_price_expr, true) as Record<string, string>,
    cache: parsed.cache_ratio as number,
    audio: parsed.audio_ratio as number,
  };
}
export function ownPrice<T>(
  values: Record<string, T>,
  id: string,
): T | undefined {
  return Object.prototype.hasOwnProperty.call(values, id)
    ? values[id]
    : undefined;
}
export function serverPricingMode(
  state: ServerPricing,
  id: string,
): "per_token" | "per_request" | "expression" {
  if (state.videoPolicies?.[id]) return state.videoPolicies[id].mode;
  return ownPrice(state.expressions, id)?.trim()
    ? "expression"
    : (ownPrice(state.perRequest, id) ?? 0) > 0
      ? "per_request"
      : "per_token";
}
export function hasServerModelPricing(
  state: ServerPricing,
  id: string,
): boolean {
  if (state.videoPolicies?.[id]) return true;
  return [
    state.input,
    state.completion,
    state.perRequest,
    state.expressions,
  ].some((values) => ownPrice<string | number>(values, id) !== undefined);
}
export function validServerRatio(value: string): boolean {
  return (
    /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()) &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0 &&
    Number(value) <= 1e9
  );
}
export function replaceServerModelRatios(
  state: ServerPricing,
  id: string,
  input: string,
  completion: string,
): PricingOption[] {
  if (
    !id.trim() ||
    !validServerRatio(input) ||
    !validServerRatio(completion) ||
    serverPricingMode(state, id) !== "per_token"
  )
    throw Error("Invalid token pricing edit");
  return [
    {
      key: "model_ratio",
      value: JSON.stringify({ ...state.input, [id]: Number(input) }),
    },
    {
      key: "completion_ratio",
      value: JSON.stringify({ ...state.completion, [id]: Number(completion) }),
    },
  ];
}
export function validServerRequestPrice(value: string): boolean {
  return validServerRatio(value) && Number(value) > 0 && Number(value) <= 10000;
}
export function replaceServerRequestPrice(
  state: ServerPricing,
  id: string,
  price: string,
): PricingOption[] {
  if (
    !id.trim() ||
    !validServerRequestPrice(price) ||
    serverPricingMode(state, id) !== "per_request"
  )
    throw Error("Invalid per-request pricing edit");
  return [
    {
      key: "model_price",
      value: JSON.stringify({ ...state.perRequest, [id]: Number(price) }),
    },
  ];
}
export function validServerExpression(value: string): boolean {
  return (
    value.trim().length > 0 && new TextEncoder().encode(value).length <= 512
  );
}
export function replaceServerDetailRatios(
  cache: string,
  audio: string,
): PricingOption[] {
  if (
    ![cache, audio].every(
      (value) => validServerRatio(value) && Number(value) <= 1000,
    )
  )
    throw Error("Invalid detail pricing ratios");
  return [
    { key: "cache_ratio", value: JSON.stringify(Number(cache)) },
    { key: "audio_ratio", value: JSON.stringify(Number(audio)) },
  ];
}
export type ServerPricingEdit =
  | { mode: "per_token"; input: string; completion: string }
  | { mode: "per_request"; price: string }
  | { mode: "expression"; expression: string };
export function replaceServerModelPricing(
  state: ServerPricing,
  id: string,
  edit: ServerPricingEdit,
): PricingOption[] {
  if (!id.trim()) throw Error("Invalid model ID");
  const remove = <T>(
    values: Record<string, T>,
    key: PricingKey,
  ): PricingOption[] => {
    if (ownPrice(values, id) === undefined) return [];
    const remaining = { ...values };
    delete remaining[id];
    return [{ key, value: JSON.stringify(remaining) }];
  };
  switch (edit.mode) {
    case "expression":
      if (!validServerExpression(edit.expression))
        throw Error("Invalid expression");
      return [
        {
          key: "model_price_expr",
          value: JSON.stringify({
            ...state.expressions,
            [id]: edit.expression,
          }),
        },
      ];
    case "per_request":
      if (!validServerRequestPrice(edit.price))
        throw Error("Invalid request price");
      return [
        ...remove(state.expressions, "model_price_expr"),
        {
          key: "model_price",
          value: JSON.stringify({
            ...state.perRequest,
            [id]: Number(edit.price),
          }),
        },
      ];
    case "per_token":
      if (!validServerRatio(edit.input) || !validServerRatio(edit.completion))
        throw Error("Invalid token pricing");
      return [
        ...remove(state.expressions, "model_price_expr"),
        ...remove(state.perRequest, "model_price"),
        {
          key: "model_ratio",
          value: JSON.stringify({ ...state.input, [id]: Number(edit.input) }),
        },
        {
          key: "completion_ratio",
          value: JSON.stringify({
            ...state.completion,
            [id]: Number(edit.completion),
          }),
        },
      ];
  }
}
export function replaceServerExpression(
  state: ServerPricing,
  id: string,
  expression: string,
): PricingOption[] {
  if (
    !id.trim() ||
    !validServerExpression(expression) ||
    serverPricingMode(state, id) !== "expression"
  )
    throw Error("Invalid expression pricing edit");
  return [
    {
      key: "model_price_expr",
      value: JSON.stringify({ ...state.expressions, [id]: expression }),
    },
  ];
}
export function readPricingAcknowledgement(value: unknown): {
  version: number;
  loaded_version: number;
} {
  if (!value || typeof value !== "object")
    throw Error("Invalid pricing acknowledgement");
  const result = value as Record<string, unknown>;
  if (!version(result.version) || !version(result.loaded_version))
    throw Error("Invalid pricing acknowledgement");
  return { version: result.version, loaded_version: result.loaded_version };
}
