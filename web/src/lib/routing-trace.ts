export interface RoutingTrace {
  schema: "routing_trace_v1";
  attempts: {
    attempt_id: string;
    node: string;
    channel_id: string;
    model: string;
    group: string;
    stage: string;
    selection: string;
    resource_id?: string;
    protection_resource_id?: string;
    snapshot_version?: string;
    snapshot_checksum?: string;
    publication_id?: string;
    source_count?: number;
    source_digest?: string;
    sources?: {
      kind: string;
      resource_id: string;
      source_channel_id: string;
      snapshot_id: string;
      sequence: string;
      published_at?: string;
    }[];
    sent: boolean;
    status?: number;
    outcome?: string;
  }[];
}
