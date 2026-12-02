import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api/http";
import { isAdmin, useSessionQueryIdentity } from "./system-access";
export type ResourceWindow = {
  from: number;
  until: number;
  complete: boolean;
  unattributed: number;
  truncated: boolean;
  rows: {
    resource_id: string;
    attempts: number;
    success: number;
    duration_samples: number;
    duration_sum_ms: number;
  }[];
};
export function readResourceWindow(v: unknown): ResourceWindow {
  const w = v as ResourceWindow;
  const int = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
  const ids = new Set<string>();
  if (
    !w ||
    !int(w.from) ||
    !int(w.until) ||
    w.until - w.from !== 300 ||
    typeof w.complete !== "boolean" ||
    typeof w.truncated !== "boolean" ||
    !int(w.unattributed) ||
    (w.complete && (w.truncated || w.unattributed > 0)) ||
    !Array.isArray(w.rows) ||
    w.rows.some((r) => {
      if (
        !r ||
        typeof r.resource_id !== "string" ||
        !r.resource_id ||
        ids.has(r.resource_id) ||
        ![r.attempts, r.success, r.duration_samples, r.duration_sum_ms].every(
          int,
        ) ||
        r.success > r.attempts ||
        r.duration_samples > r.success
      )
        return true;
      ids.add(r.resource_id);
      return false;
    })
  )
    throw Error("Invalid resource observations");
  return w;
}
export function useResourceWindow() {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["routing-resource-window", identity],
    enabled: isAdmin(identity[3]),
    retry: false,
    refetchInterval: 15000,
    queryFn: async ({ signal }) =>
      readResourceWindow(await apiGet("/api/resource/routing-window", signal)),
  });
}
