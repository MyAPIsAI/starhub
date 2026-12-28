import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import { useSessionQueryIdentity, isAdmin } from "../system-access";
import { validatePublicStatusObservations } from "../public-status";

export type PublicServiceState =
  "operational" | "degraded" | "unavailable" | "unknown";
export interface PublicStatusMetric {
  timing_scope?: "unknown" | "legacy" | "mixed" | "request_v1";
  total_requests: number;
  cancelled_count?: number;
  insufficient_data?: boolean;
  success_count: number;
  failed_count: number;
  success_rate: number | null;
  avg_duration_ms: number | null;
  first_content_p95_ms?: number | null;
  first_content_samples?: number;
}
export interface PublicStatusModel {
  id: string;
  vendor: string;
  vendor_display: string;
  available: boolean;
  state: PublicServiceState;
  recent: PublicStatusMetric;
  recent_15m?: PublicStatusMetric;
  hours?: Array<PublicStatusMetric & { from: number; until: number }>;
  history: PublicStatusMetric;
  days: Array<PublicStatusMetric & { date: string }>;
}
export interface PublicStatusOverview {
  scope?: {
    group: string;
    groups: { id: string; name: string }[];
    kind: "public" | "account" | "internal";
    min_samples: number;
  };
  state_window_seconds?: number;
  generated_at: number;
  window_start: number;
  window_end: number;
  window_15m_start?: number;
  history_start: string;
  timezone: "UTC";
  state: PublicServiceState;
  models: PublicStatusModel[];
}
export function usePublicStatus(group = "", internal = false) {
  const identity = useSessionQueryIdentity();
  const kind =
    identity[1] == null
      ? "public"
      : internal && isAdmin(identity[3])
        ? "internal"
        : "account";
  const endpoint =
    kind === "internal"
      ? "admin-overview"
      : kind === "account"
        ? "account-overview"
        : "overview";
  return useQuery({
    queryKey: ["public-status-overview", identity, kind, group],
    retry: false,
    refetchInterval: 60000,
    queryFn: async ({ signal }) => {
      const view = await apiGet<PublicStatusOverview>(
        `/api/status/${endpoint}${group ? "?" + new URLSearchParams({ group }) : ""}`,
        signal,
        { handleUnauthorizedLocally: true },
      );
      if (
        !view ||
        !Array.isArray(view.models) ||
        view.timezone !== "UTC" ||
        !Number.isSafeInteger(view.generated_at)
      )
        throw new Error("Invalid public status response");
      if (
        (kind !== "public" || group || view.scope) &&
        (!view.scope ||
          view.scope.kind !== kind ||
          !Array.isArray(view.scope.groups) ||
          view.scope.groups.some(
            (row) =>
              !row ||
              typeof row.id !== "string" ||
              !row.id ||
              typeof row.name !== "string",
          ) ||
          !Number.isSafeInteger(view.scope.min_samples) ||
          view.scope.min_samples < 1 ||
          (group && view.scope.group !== group) ||
          (view.scope.group &&
            !view.scope.groups.some((row) => row.id === view.scope?.group)))
      )
        throw new Error("Status scope is unavailable");
      return validatePublicStatusObservations(view);
    },
  });
}
