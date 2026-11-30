import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import {
  ROLE_ADMIN,
  ROLE_ROOT,
  useSystemAccess,
  useSessionQueryIdentity,
} from "../system-access";

export interface RoutingSyncStatus {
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
    } | null;
  };
}

export function useRoutingSyncStatus() {
  const role = useSystemAccess((s) => s.role);
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["routing-sync-status", ...identity],
    enabled: role === ROLE_ROOT || role === ROLE_ADMIN,
    queryFn: ({ signal }) =>
      apiGet<RoutingSyncStatus>("/api/resource/routing-status", signal),
    refetchInterval: 5000,
  });
}
