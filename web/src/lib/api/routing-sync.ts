import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import { parseRoutingSyncStatus } from "../routing-sync-observation";
import {
  ROLE_ADMIN,
  ROLE_ROOT,
  useSystemAccess,
  useSessionQueryIdentity,
} from "../system-access";

export interface RoutingSyncStatus {
  instance_id?: string;
  pending_events?: number;
  loaded_snapshot?: {
    snapshot_version: string;
    checksum: string;
    published_at: string;
    items: RoutingItemObservation[];
  } | null;
  events?:
    | {
        event_id: string;
        path: string;
        created_at: number;
        delivered_at: number;
        last_error: string;
        attempts: number;
      }[]
    | null;
  synchronization: {
    directory_receipt?: {
      snapshot_id: string;
      source: string;
      sequence: number;
      checksum: string;
      resource_revision: number;
      received_at: string;
    } | null;
    received: {
      snapshot_version: string;
      checksum: string;
      received_at: string;
      published_at: string;
    } | null;
    serving_process: {
      instance_id: string;
      snapshot_version: string;
      checksum: string;
      loaded_at: string;
      stale: boolean;
      last_error: string;
      last_rejected_error: string;
      last_rejected_version: string;
      last_rejected_at?: string;
      observed_at?: string;
    };
    instances: {
      instance_id: string;
      snapshot_version: string;
      checksum: string;
      last_seen: string;
      last_error: string;
    }[];
    inventory: {
      id: string;
      sequence: number;
      source: string;
      revision: number;
      published_at?: string;
      received_at?: string;
    } | null;
  };
}

export interface RoutingItemObservation {
  resource_id: string;
  channel_id: string;
  model_id: string;
  model_name: string;
  price_tier: number;
  quality_level: string;
  state: string;
  trend: string;
  score: number;
  local_state: "unknown" | "normal" | "circuit" | "recovering" | "downweight";
}

export function useRoutingSyncStatus() {
  const role = useSystemAccess((s) => s.role);
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["routing-sync-status", ...identity],
    enabled: role === ROLE_ROOT || role === ROLE_ADMIN,
    queryFn: async ({ signal }) =>
      parseRoutingSyncStatus(
        await apiGet<unknown>("/api/resource/routing-status", signal),
      ),
    retry: false,
    refetchInterval: 5000,
  });
}
