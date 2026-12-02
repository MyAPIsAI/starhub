import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import {
  auditURL,
  parseAuditPage,
  parseAuditOptions,
  type AuditFilters,
} from "../audit";
import { isAdmin, useSessionQueryIdentity } from "../system-access";

export function useAdminAudit(
  page = 1,
  pageSize = 20,
  filters: AuditFilters = { search: "", method: "", actor: "", days: "all" },
) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["admin-audit", ...identity, page, pageSize, filters],
    enabled: identity[1] !== null && isAdmin(identity[3]),
    retry: false,
    queryFn: async ({ signal }) =>
      parseAuditPage(
        await apiGet<unknown>(auditURL(page, pageSize, filters), signal),
      ),
  });
}
export function useAuditOptions() {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["admin-audit", "options", ...identity],
    enabled: identity[1] !== null && isAdmin(identity[3]),
    retry: false,
    queryFn: async ({ signal }) =>
      parseAuditOptions(await apiGet<unknown>("/api/audit/options", signal)),
  });
}
