// Usage and logs API hooks — wrappers around the Go backend's
// /api/user/usage and /api/log endpoints.
//
// These power the console overview's metrics, charts, and recent-
// requests table with real backend data instead of the demo store.

import { quotaMoneyNano } from "../money";
import {
  readAdmissionEvidence,
  type AdmissionEvidence,
} from "../admission-evidence";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { usePreferences } from "../preferences";
import { useSearchParams } from "react-router-dom";
import { requestLogQuery } from "../request-log-query";
import { apiGet } from "./http";
import { catalogModels } from "../../config/models";
import { useSessionQueryIdentity } from "../system-access";
import type { BillingDetails } from "../billing-details";
import type { RoutingTrace } from "../routing-trace";

// --- Types matching the backend DailyUsage struct (model/log.go) ---

export interface DailyUsage {
  quota_nano?: string;
  unfunded_quota_nano?: string;
  date: string; // "2006-01-02"
  requests: number;
  quota: number; // backend quota units (1 USD = 500,000 quota)
  unfunded_quota: number;
  prompt_tokens: number;
  completion_tokens: number;
  success_count: number;
  failed_count: number;
  cancelled_count?: number;
}

export interface ModelDailyUsage {
  success_count?: number;
  failed_count?: number;
  cancelled_count?: number;
  quota_nano?: string;
  unfunded_quota_nano?: string;
  date: string;
  model: string;
  requests: number;
  quota: number;
  prompt_tokens: number;
  completion_tokens: number;
}

export interface TokenDailyUsage {
  quota_nano?: string;
  unfunded_quota_nano?: string;
  date: string;
  token_id: number;
  token_name: string;
  requests: number;
  quota: number;
  prompt_tokens: number;
  completion_tokens: number;
}

export interface UsageResponse {
  days: number;
  items: DailyUsage[];
  by_model?: ModelDailyUsage[];
  by_token?: TokenDailyUsage[];
}

// --- Types matching the backend Log struct (model/log.go) ---

export interface LogRow {
  local_resource_instance_id?: string;
  billing_exemption?: "empty_response" | "content_filtered" | "interrupted";
  log_reference?: string;
  owner_reference?: string;
  token_reference?: string;
  channel_reference?: string;
  user_name?: string;
  channel_name?: string;
  timing_version?: number;
  first_content_ms?: number | null;
  response_duration_ms?: number | null;
  request_mode?: string;
  call_type?: string;
  admission_evidence?: AdmissionEvidence;
  billing_recovery_status?: "recovered" | "pending" | "unknown";
  billing_recovery_completed_at?: number;
  request_group?: string;
  actual_vendor?: string;
  actual_model?: string;
  routing_trace?: RoutingTrace;
  billing_details?: BillingDetails;
  billing_evidence?: string;
  request_path?: string;
  request_id?: string;
  http_status?: number;
  failure_stage?: string;
  error_code?: string;
  error_message?: string;
  request_observed?: boolean;
  admission_rejected?: boolean;
  upstream_attempts?: number;
  quota_nano?: string;
  unfunded_quota_nano?: string;
  id: number;
  user_id: number;
  token_id: number;
  token_name: string;
  channel_id: number;
  model: string;
  requested_model?: string;
  protocol?: string;
  usage_source?: string;
  prompt_tokens: number;
  completion_tokens: number;
  quota: number;
  unfunded_quota: number;
  used_channels: string;
  duration_ms: number;
  status: number; // 1=success, 2=failed
  created_at: number; // unix seconds
}

export interface LogsResponse {
  filtering_supported?: boolean;
  items: LogRow[];
  total: number;
  page: number;
  page_size: number;
  summary?: LogPageSummary;
}

export interface LogPageSummary {
  charged_nano?: string;
  client_429_count?: number;
  account_concurrency_rejected?: number;
  replica_concurrency_rejected?: number;
  upstream_429_attempts?: number;
  retried_success_requests?: number;
  unlogged_requests?: number;
  observed_requests: number;
  rejected_requests: number;
  upstream_attempts: number;
  historical_requests: number;
  success_count: number;
  failed_count: number;
  cancelled_count: number;
}

// --- Hooks ---

export function useUserUsage(days: number = 7) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["user-usage", identity, days] as const,
    enabled: identity[1] !== null,
    queryFn: ({ signal }) =>
      apiGet<UsageResponse>(`/api/user/usage?days=${days}`, signal),
  });
}

export function useTokenUsage(tokenId: number, days: number = 7) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["token-usage", identity, tokenId, days] as const,
    queryFn: ({ signal }) =>
      apiGet<UsageResponse>(
        `/api/user/usage?days=${days}&token_id=${tokenId}`,
        signal,
      ),
    enabled: identity[1] !== null && tokenId > 0,
  });
}

export function useLogs(
  page: number = 1,
  pageSize: number = 20,
  scope?: "mine",
) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: [
      "logs",
      identity,
      page,
      pageSize,
      ...(scope ? [scope] : []),
    ] as const,
    enabled: identity[1] !== null,
    queryFn: async ({ signal }) => {
      const result = await apiGet<LogsResponse>(
        `/api/log?p=${page}&page_size=${pageSize}${scope ? "&scope=mine" : ""}`,
        signal,
      );
      if (
        scope &&
        (!Array.isArray(result.items) ||
          result.items.some((row) => row.user_id !== identity[1]))
      )
        throw Error("Current-account log ownership was not confirmed");
      return result;
    },
  });
}

// --- Constants for unit conversion ---

// Backend: 1 USD = 500,000 quota units (common.QuotaPerUSD)
const QUOTA_PER_USD = 500_000;
// Frontend: 1 USD = 1,000,000,000 nano-USD
const NANO_PER_USD = 1_000_000_000;
const NANO_PER_QUOTA = BigInt(NANO_PER_USD / QUOTA_PER_USD); // 2000

/** Convert backend quota units to a nano-USD string. */
export function quotaToNanoUsd(quota: number): string {
  return (BigInt(Math.trunc(quota)) * NANO_PER_QUOTA).toString();
}

/** Convert backend quota units to a USD number. */
export function quotaToUsdNumber(quota: number): number {
  return quota / QUOTA_PER_USD;
}

// --- Vendor resolution ---

// Build a lookup from exact model id → vendor name, plus prefix → vendor
// for models not in the catalog but sharing a known prefix (e.g.
// "gpt-4o-mini" → "OpenAI").
const vendorByModelId = new Map<string, string>();
const vendorByPrefix: [string, string][] = [];
for (const model of catalogModels) {
  vendorByModelId.set(model.id, model.vendor);
}
// Ordered prefix table for fuzzy matching. Longer prefixes first so
// "dall-e" wins over "dall".
const knownPrefixes: [string, string][] = [
  ["gpt-", "OpenAI"],
  ["o1-", "OpenAI"],
  ["o3-", "OpenAI"],
  ["o4-", "OpenAI"],
  ["dall-e", "OpenAI"],
  ["tts-", "OpenAI"],
  ["whisper", "OpenAI"],
  ["claude-", "Anthropic"],
  ["gemini-", "Google"],
  ["deepseek-", "DeepSeek"],
  ["qwen-", "Qwen"],
];
vendorByPrefix.push(...knownPrefixes);

/** Resolve a vendor display name from a model id. Falls back to the
 *  model's first dash-segment when no known prefix matches. */
export function resolveVendor(modelId: string): string {
  const exact = vendorByModelId.get(modelId);
  if (exact) return exact;
  const lower = modelId.toLowerCase();
  for (const [prefix, vendor] of vendorByPrefix) {
    if (lower.startsWith(prefix)) return vendor;
  }
  return modelId.split("-")[0] ?? modelId;
}

// --- Adapter: LogRow -> PreviewRequest-compatible shape ---

/**
 * Adapt a backend LogRow to the PreviewRequest shape expected by the
 * request-history component. The vendor field is resolved from the
 * model catalog and a prefix table; duration_ms and status come from
 * the backend Log table.
 */
const canonicalReference = (
  exact: unknown,
  legacy: number,
): string | undefined => {
  if (
    typeof exact === "string" &&
    /^[1-9]\d{0,18}$/.test(exact) &&
    BigInt(exact) <= 9223372036854775807n
  )
    return exact;
  return Number.isSafeInteger(legacy) && legacy > 0
    ? String(legacy)
    : undefined;
};
export function adaptLogRow(log: LogRow): PreviewRequestLike {
  const logID = canonicalReference(
    log.log_reference?.replace(/^log_/, ""),
    log.id,
  );
  if (!logID) throw Error("Invalid canonical request log reference");
  return {
    admission_evidence: readAdmissionEvidence(log.admission_evidence),
    trace_id: `log_${logID}`,
    owner_id: Number.isSafeInteger(log.user_id) ? log.user_id : undefined,
    owner_reference: canonicalReference(log.owner_reference, log.user_id),
    owner_name: log.user_name,
    channel_name: log.channel_name,
    key_name: log.token_name,
    request_mode: log.request_mode,
    call_type: log.call_type,
    tier: log.request_group || log.billing_details?.group,
    ttft_ms:
      typeof log.first_content_ms === "number" &&
      Number.isSafeInteger(log.first_content_ms) &&
      log.first_content_ms >= 0
        ? log.first_content_ms
        : undefined,
    duration_measured:
      log.timing_version && log.timing_version > 0
        ? typeof log.response_duration_ms === "number" &&
          Number.isSafeInteger(log.response_duration_ms) &&
          log.response_duration_ms >= 0
        : Number.isFinite(log.duration_ms) && log.duration_ms > 0,
    source: "api",
    request_id: log.request_id || undefined,
    http_status: log.http_status || undefined,
    failure_stage: log.failure_stage || undefined,
    billing_recovery_status: log.billing_recovery_status,
    billing_recovery_completed_at: log.billing_recovery_completed_at,
    upstream_attempts: log.request_observed ? log.upstream_attempts : undefined,
    time: new Date(log.created_at * 1000).toISOString(),
    model: log.model,
    requested_model: log.requested_model || log.model,
    actual_model: log.actual_model ?? (log.channel_id > 0 ? log.model : ""),
    routing_trace: log.routing_trace,
    local_resource_instance_id: canonicalReference(
      log.local_resource_instance_id,
      0,
    ),
    channel_id: canonicalReference(log.channel_reference, log.channel_id),
    usage_source:
      log.usage_source === "upstream" ||
      log.usage_source === "admission_estimate"
        ? log.usage_source
        : undefined,
    protocol: log.request_path?.replace(/\/$/, "").endsWith("/responses")
      ? "Responses"
      : log.protocol === "OpenAI" ||
          log.protocol === "Anthropic" ||
          log.protocol === "Gemini" ||
          log.protocol === "Responses"
        ? log.protocol
        : undefined,
    vendor: resolveVendor(log.model),
    status: log.status === 1 ? "success" : "failed",
    outcome:
      log.status === 3 ? "cancelled" : log.status === 1 ? "success" : "failed",
    cost_nano: quotaMoneyNano(log.quota_nano, log.quota),
    duration_ms: log.duration_ms,
    key_id: canonicalReference(log.token_reference, log.token_id) ?? "",
    token_billing: tokenBillingFacts(log.billing_evidence),
    billing_details: log.billing_details,
    billing_exemption: log.billing_exemption,
    pricing_revision: log.billing_details?.available
      ? log.billing_details.price_version
      : undefined,
    input_tokens: log.prompt_tokens,
    output_tokens: log.completion_tokens,
    error_code: log.error_code || "",
    error_message: log.error_message || "",
  };
}

export interface PreviewRequestLike {
  local_resource_instance_id?: string;
  billing_exemption?: "empty_response" | "content_filtered" | "interrupted";
  owner_reference?: string;
  owner_name?: string;
  channel_name?: string;
  key_name?: string;
  request_mode?: string;
  call_type?: string;
  tier?: string;
  ttft_ms?: number;
  duration_measured?: boolean;
  admission_evidence?: AdmissionEvidence;
  billing_recovery_status?: "recovered" | "pending" | "unknown";
  billing_recovery_completed_at?: number;
  routing_trace?: RoutingTrace;
  owner_id?: number;
  billing_details?: BillingDetails;
  pricing_revision?: string;
  token_billing?: TokenBillingFact[];
  request_id?: string;
  http_status?: number;
  failure_stage?: string;
  upstream_attempts?: number;
  source?: "api";
  trace_id: string;
  time: string;
  model: string;
  requested_model: string;
  actual_model: string;
  channel_id?: string;
  usage_source?: "upstream" | "admission_estimate";
  protocol?: "OpenAI" | "Anthropic" | "Gemini" | "Responses";
  outcome?: "success" | "failed" | "cancelled";
  vendor: string;
  status: "success" | "failed";
  cost_nano: string;
  duration_ms: number;
  key_id: string;
  input_tokens: number;
  output_tokens: number;
  error_code: string;
  error_message: string;
}

/**
 * Fetch backend logs with a larger page size for the requests page.
 * Returns adapted PreviewRequest-compatible objects.
 */
export function useBackendRequests(pageSize: number = 20) {
  const timeZone = usePreferences((state) => state.displayTimeZone);
  const timeZoneResolved = usePreferences((state) => state.timeZoneResolved);
  const identity = useSessionQueryIdentity();
  const [params] = useSearchParams();
  const { page, bounds, search } = requestLogQuery(params, timeZone, pageSize);
  const query = useQuery({
    queryKey: ["logs", "filtered", identity, search.toString()],
    queryFn: async ({ signal }) => {
      const data = await apiGet<LogsResponse>(`/api/log?${search}`, signal);
      if (data.filtering_supported !== true)
        throw new Error("request_log_filters_unavailable");
      return data;
    },
    enabled: identity[1] !== null && !bounds.error && timeZoneResolved,
  });
  const { isLoading, error, refetch } = query;
  const data = bounds.error || error ? undefined : query.data;
  // Stable rows keep URL-selected detail effects from reopening on each render.
  const rows = useMemo(
    () => (data?.items ?? []).map(adaptLogRow),
    [data?.items],
  );
  return {
    rows,
    total: data?.total ?? 0,
    page,
    summary: data?.summary,
    loading: isLoading,
    error: bounds.error ? new Error("Invalid report time range") : error,
    refetch,
  };
}

export interface TokenBillingFact {
  kind: string;
  tokens: number;
  rate?: string;
}
export function tokenBillingFacts(
  raw?: string,
): TokenBillingFact[] | undefined {
  if (!raw || raw.length > 100000) return undefined;
  try {
    const evidence = JSON.parse(raw);
    if (evidence.version !== 1 || !evidence.usage) return undefined;
    const u = evidence.usage,
      d = u.prompt_tokens_details ?? {},
      out = u.completion_tokens_details ?? {};
    const count = (value: unknown) =>
      typeof value === "number" && Number.isSafeInteger(value) && value >= 0
        ? value
        : 0;
    const prompt = count(u.prompt_tokens),
      completion = count(u.completion_tokens);
    const read = Math.min(count(d.cached_tokens), prompt),
      write = Math.min(count(d.cache_write_tokens), prompt - read);
    const five = Math.min(count(d.cache_write_5m_tokens), write),
      hour = Math.min(count(d.cache_write_1h_tokens), write - five);
    const audio = Math.min(count(d.audio_tokens), prompt - read - write),
      audioOut = Math.min(count(out.audio_tokens), completion);
    const rates = evidence.price?.TokenRates;
    return [
      ["input", prompt - read - write - audio, "input_per_m"],
      ["output", completion - audioOut, "output_per_m"],
      ["read", read, "cache_read_per_m"],
      ["write", write - five - hour, "cache_write_per_m"],
      ["5m", five, "cache_write_5m_per_m"],
      ["1h", hour, "cache_write_1h_per_m"],
      ["audio_in", audio, "audio_input_per_m"],
      ["audio_out", audioOut, "audio_output_per_m"],
    ].map(([kind, tokens, key]) => ({
      kind: String(kind),
      tokens: Number(tokens),
      rate: typeof rates?.[key] === "string" ? rates[key] : undefined,
    }));
  } catch {
    return undefined;
  }
}
