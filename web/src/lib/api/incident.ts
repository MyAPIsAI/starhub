import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut } from "./http";
import type { LocalizedText } from "../localized-text";
import {
  parseIncidentDetails,
  parseIncidentList,
  parseIncidentUpdate,
} from "../incident-observation";
import {
  isAdmin,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../system-access";

export interface ServiceIncident {
  id: number;
  title: string;
  description: string;
  titles?: LocalizedText;
  descriptions?: LocalizedText;
  component: string;
  status: string;
  severity: string;
  created_at: number;
  updated_at: number;
  revision?: number;
  resolved_at?: number;
  latest_update?: IncidentUpdate;
}

export interface IncidentUpdate {
  id: number;
  incident_id: number;
  status: string;
  message: string;
  messages?: LocalizedText;
  created_at: number;
  public?: boolean;
}

export interface IncidentDetails {
  incident: ServiceIncident;
  updates: IncidentUpdate[] | null;
}

export function useIncidentDetails(id: number, enabled: boolean) {
  const identity = useSessionQueryIdentity();
  const role = useSystemAccess((s) => s.role);
  const account = useSystemAccess((s) => s.session.accountId);
  return useQuery({
    queryKey: ["incidents", "detail", identity, id],
    enabled: enabled && account !== null && isAdmin(role),
    retry: false,
    queryFn: async ({ signal }) =>
      parseIncidentDetails(
        await apiGet<unknown>(`/api/incident/${id}`, signal),
        id,
      ),
  });
}

export function useAddIncidentUpdate() {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (input: {
      id: number;
      status: string;
      message: string;
      messages?: LocalizedText;
      expected_revision: number;
      public: boolean;
      severity?: string;
    }) =>
      parseIncidentUpdate(
        await apiPut<unknown>(`/api/incident/${input.id}`, {
          status: input.status,
          message: input.message,
          messages: input.messages,
          expected_revision: input.expected_revision,
          public: input.public,
          ...(input.severity === undefined ? {} : { severity: input.severity }),
        }),
        input,
      ),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["incidents"] });
      void client.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
}

export function useAdminIncidents(enabled: boolean) {
  const identity = useSessionQueryIdentity();
  const role = useSystemAccess((s) => s.role);
  const account = useSystemAccess((s) => s.session.accountId);
  return useQuery({
    queryKey: ["incidents", "admin", identity],
    enabled: enabled && account !== null && isAdmin(role),
    retry: false,
    queryFn: async ({ signal }) =>
      parseIncidentList(await apiGet<unknown>("/api/incident", signal)),
  });
}

export function usePublicIncidents() {
  return useQuery({
    queryKey: ["incidents", "public"],
    retry: false,
    refetchInterval: 60000,
    queryFn: async ({ signal }) =>
      (await apiGet<ServiceIncident[] | null>(
        "/api/status/incidents",
        signal,
      )) ?? [],
  });
}

export function useCreateIncident() {
  const client = useQueryClient();
  const identity = useSessionQueryIdentity();
  return useMutation({
    retry: false,
    mutationFn: (input: {
      title: string;
      description: string;
      titles?: LocalizedText;
      descriptions?: LocalizedText;
      component: string;
      severity?: string;
    }) => apiPost<ServiceIncident>("/api/incident", input),
    onSuccess: (incident) => {
      client.setQueryData<ServiceIncident[]>(
        ["incidents", "admin", identity],
        (previous) =>
          [
            incident,
            ...(previous ?? []).filter((entry) => entry.id !== incident.id),
          ].slice(0, 20),
      );
      void client.invalidateQueries({ queryKey: ["incidents"] });
      void client.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
}
