import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import { validatePublicStatusObservations } from "../public-status";

export type PublicServiceState =
  "operational" | "degraded" | "unavailable" | "unknown";
export interface PublicStatusMetric {
  timing_scope?: "unknown" | "legacy" | "mixed" | "request_v1";
  total_requests: number;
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
export function usePublicStatus() {
  return useQuery({
    queryKey: ["public-status-overview"],
    retry: false,
    refetchInterval: 60000,
    queryFn: async ({ signal }) => {
      const view = await apiGet<PublicStatusOverview>(
        "/api/status/overview",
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
      return validatePublicStatusObservations(view);
    },
  });
}
