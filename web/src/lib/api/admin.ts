import { quotaMoneyNano, formatMoney } from "../money";
// Admin API hooks — typed wrappers around the Go backend's admin-only
// endpoints: /api/user (list + update), /api/audit, /api/metrics,
// /api/channel (list + test).
//
// The admin portal (pages/admin/index.tsx) uses these to replace the
// demo store with real backend data.

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut, apiPost } from "./http";
import { isAdmin, useSessionQueryIdentity } from "../system-access";

// --- Types: Users ---

/** Backend publicUser shape (controller/user.go publicUser). */
export interface AdminUser {
  id: number;
  username: string;
  email: string;
  role: number;
  status: number; // 1 = enabled, 2 = disabled
  quota_nano?: string;
  used_quota_nano?: string;
  quota: number; // Legacy quota ticks.
  used_quota: number; // Legacy quota ticks.
  group: string;
  aff_code: string;
  inviter_id: number;
  created_at: number; // unix seconds
  directory?: {
    masked_phone: string;
    month_spend_nano: string;
    key_count: number;
    enabled_key_count?: number;
    request_count?: string;
    total_tokens?: string;
    last_call_at: number;
    month_from: number;
    month_until: number;
  };
}

export interface UpdateUserInput {
  id: number;
  quota?: number;
  expected_quota?: number;
  status?: number;
  group?: string;
  password?: string;
}

export type { AuditLogEntry, AuditLogPage } from "../audit";
export { useAdminAudit } from "./audit";

// --- Types: Metrics ---

export interface RequestCounter {
  class: string;
  count: number;
}

export interface ChannelStat {
  channel_id: number;
  samples: number;
  success_rate: number;
  avg_ttft_ms: number;
  p95_ttft_ms: number;
  avg_latency_ms: number;
  last_ttft_ms: number;
  last_attempt_at: number; // unix seconds
}

export interface MetricsSnapshot {
  usage: {
    total_requests: number;
    success_count: number;
    failed_count: number;
  };
  requests: RequestCounter[] | null;
  channel_stats: ChannelStat[] | null;
  window: number;
  affinity: unknown[];
  generated_at: number; // unix seconds
}

// --- Types: Channels ---

export interface ChannelResourceState {
  state: "enabled" | "partial" | "closed";
  total: number;
  enabled: number;
  resources: {
    model: string;
    enabled: boolean;
    upstream_models?: string[];
    groups?: string[];
  }[];
}

export interface AdminChannel {
  local_resources?: boolean;
  external_channel_id?: string;
  endpoint_code?: string;
  traffic_policy?: {
    max_concurrency: number;
    first_byte_timeout_ms: number;
    total_timeout_ms: number;
    slow_response_threshold_ms: number;
    slow_response_consecutive: number;
    cooldown_seconds: number;
  };
  category?: "" | "official" | "cloud" | "self_hosted" | "reseller";
  vendor?: string;
  supported_protocols?: string[] | null;
  billing_policy?: {
    empty_response: boolean;
    content_filtered: boolean;
    interrupted: boolean;
  };
  protocol_probes?: Record<
    string,
    {
      model: string;
      protocol: string;
      scope?: string;
      ok: boolean;
      http_status: number;
      elapsed_ms: number;
      checked_at: number;
      code?: string;
    }
  >;
  resource_state?: ChannelResourceState;
  model_capabilities?: Record<string, string>;
  model_observations?: Record<
    string,
    import("./channel").ChannelModelObservation
  >;
  task_plugin_id?: number;
  id: number;
  name: string;
  type: number;
  key: string; // masked
  key_mode: string;
  key_count: number;
  multi_key_status: number[] | null;
  base_url: string;
  api_version?: string;
  models: string;
  group: string;
  status: number;
  priority: number;
  weight: number;
  response_time: number;
  used_quota: number;
  created_at: number; // unix seconds
}

/** Backend channelTestResult (controller/channel.go:232). */
export interface ChannelTestResult {
  protocol?: string;
  diagnostic?: {
    upstream_status: number;
    provider_code?: string;
    request_id?: string;
  };
  image_url?: string;
  image_data?: string;
  preview_status?: string;
  code?: string;
  scope?: "catalog" | "video_api" | "image" | "local" | "protected_skip" | "";
  ok: boolean;
  model: string;
  elapsed_ms: number;
  message: string;
  status: number;
}

/** Per-key upstream usage from /api/channel/{id}/upstream-usage. */
export interface UpstreamKeyUsage {
  code?: string;
  total_used_nano?: string;
  total_available_nano?: string;
  total_granted_nano?: string;
  key_index: number;
  key_masked: string;
  available: boolean;
  error?: string;
  name?: string;
  total_used: number;
  total_available: number;
  total_granted: number;
  unlimited: boolean;
  expires_at: number;
  model_limits?: unknown;
  user_quota?: {
    total_available: number;
    total_used: number;
  };
}

/** Aggregated upstream usage result. */
export interface ChannelProbeUsage {
  image_tests: number;
  image_successes: number;
  images: number;
  uncertain_images: number;
  video_tests: number;
  video_successes: number;
  video_seconds: number;
  video_output_tokens: string;
  missing_video_usage: number;
  pending_videos: number;
}

export interface UpstreamUsageResult {
  probe_usage_status?: "ok" | "unavailable";
  probe_usage?: ChannelProbeUsage;
  status?: "ok" | "partial" | "unsupported" | "failed";
  code?: string;
  channel_id: number;
  channel_name: string;
  local_used_quota: number;
  local_used_quota_nano?: string;
  upstream_total_used_nano?: string;
  diff_nano?: string;
  keys: UpstreamKeyUsage[];
  upstream_total_used: number;
  diff: number;
  supported: boolean;
}

// --- Query keys ---

const ADMIN_USERS_KEY = ["admin-users"] as const;
const ADMIN_METRICS_KEY = ["admin-metrics"] as const;
const ADMIN_CHANNELS_KEY = ["admin-channels"] as const;

// --- Hooks: Users ---

export function useAdminUsers(directory = false, owner?: string) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: [
      ...ADMIN_USERS_KEY,
      identity,
      directory,
      ...(owner === undefined ? [] : [owner]),
    ],
    enabled:
      identity[1] !== null &&
      isAdmin(identity[3]) &&
      (!directory || owner === undefined || /^[1-9]\d*$/.test(owner)),
    queryFn: async ({ signal }) => {
      const data = await apiGet<AdminUser[] | { items: AdminUser[] }>(
        directory
          ? `/api/user?directory=1${owner ? `&page=1&user_id=${owner}` : ""}`
          : "/api/user",
        signal,
      );
      const items = Array.isArray(data) ? data : data.items;
      if (!Array.isArray(items)) throw Error("Invalid account list");
      return owner ? items.filter((user) => String(user.id) === owner) : items;
    },
  });
}

export function useAdminDirectory(
  page: number,
  search: string,
  status: string,
  enabled: boolean,
) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: [...ADMIN_USERS_KEY, identity, "directory", page, search, status],
    enabled: enabled && identity[1] !== null && isAdmin(identity[3]),
    retry: false,
    queryFn: async ({ signal }) => {
      const data = await apiGet<
        | AdminUser[]
        | { items: AdminUser[]; total: number; page: number; page_size: number }
      >(
        `/api/user?${new URLSearchParams({ directory: "1", page: String(page), q: search, status })}`,
        signal,
      );
      // Bound legacy deployments during a rolling update; new servers paginate before aggregation.
      if (Array.isArray(data)) {
        if (data.length > 100)
          throw Error("Account directory pagination is required");
        const normalize = (value: string) =>
          value.replace(/\s/g, "").toLowerCase();
        const rows = data.filter(
          (user) =>
            (!status || String(user.status) === status) &&
            normalize(
              `${user.username} #${user.id} ${user.directory?.masked_phone ?? ""}`,
            ).includes(normalize(search)),
        );
        return {
          items: rows.slice((page - 1) * 20, page * 20),
          total: rows.length,
        };
      }
      if (
        !data ||
        data.page !== page ||
        data.page_size !== 20 ||
        !Number.isSafeInteger(data.total) ||
        data.total < 0 ||
        !Array.isArray(data.items) ||
        data.items.length > 20 ||
        !data.items.every(
          (user) => Number.isSafeInteger(user.id) && user.id > 0,
        )
      )
        throw Error("Invalid account directory page");
      return data;
    },
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateUserInput) => apiPut<null>("/api/user", input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ADMIN_USERS_KEY });
    },
  });
}

// --- Hooks: Metrics ---

export function useAdminMetrics(enabled = true) {
  return useQuery({
    queryKey: ADMIN_METRICS_KEY,
    enabled,
    queryFn: ({ signal }) => apiGet<MetricsSnapshot>("/api/metrics", signal),
    refetchInterval: 15000,
  });
}

// --- Hooks: Channels ---

export function useAdminChannels() {
  return useQuery({
    queryKey: ADMIN_CHANNELS_KEY,
    queryFn: ({ signal }) => apiGet<AdminChannel[]>("/api/channel", signal),
  });
}

export function useTestChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    // Release inline image bytes when the dialog resets its mutation observer.
    gcTime: 0,
    mutationFn: ({
      id,
      model,
      mode,
      protocol,
    }: {
      id: number;
      model?: string;
      mode?: "image";
      protocol?: string;
    }) =>
      apiPost<ChannelTestResult>(
        `/api/channel/test/${id}?${new URLSearchParams({ ...(model ? { model } : {}), ...(mode ? { mode } : {}), ...(protocol ? { protocol } : {}) })}`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ADMIN_CHANNELS_KEY });
      queryClient.invalidateQueries({ queryKey: ADMIN_METRICS_KEY });
    },
  });
}

export function fetchUpstreamUsage(id: number, signal: AbortSignal) {
  return apiGet<UpstreamUsageResult>(
    `/api/channel/${id}/upstream-usage`,
    signal,
  );
}

// --- Helpers ---

const STATUS_ENABLED = 1;

export function userStatusText(status: number): string {
  return status === STATUS_ENABLED ? "NORMAL" : "DISABLED";
}

export function userIsActive(status: number): boolean {
  return status === STATUS_ENABLED;
}

/** Preserve exact server money and support legacy quota projections. */
export function quotaToUsd(quota: number, exact?: string): string {
  return formatMoney(quotaMoneyNano(exact, quota), "detail").replace("$", "");
}
