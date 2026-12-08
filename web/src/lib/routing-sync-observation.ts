import type { RoutingSyncStatus } from "./api/routing-sync";
import type { ResourceCatalog } from "./resource-catalog";

const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === "string";
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const nullable = (v: unknown, valid: (v: unknown) => boolean) =>
  v == null || valid(v);

export function parseRoutingSyncStatus(value: unknown): RoutingSyncStatus {
  const invalid = () => {
    throw new Error("Invalid routing synchronization observation");
  };
  if (!object(value) || !object(value.synchronization)) return invalid();
  const sync = value.synchronization;
  if (
    !object(sync.serving_process) ||
    !string(sync.serving_process.instance_id) ||
    !string(sync.serving_process.snapshot_version) ||
    !string(sync.serving_process.checksum) ||
    !string(sync.serving_process.loaded_at) ||
    !["observed_at", "last_rejected_at"].every(
      (key) =>
        sync.serving_process &&
        object(sync.serving_process) &&
        (sync.serving_process[key] === undefined ||
          string(sync.serving_process[key])),
    ) ||
    typeof sync.serving_process.stale !== "boolean" ||
    !string(sync.serving_process.last_error) ||
    !string(sync.serving_process.last_rejected_error) ||
    !string(sync.serving_process.last_rejected_version) ||
    !Array.isArray(sync.instances) ||
    !sync.instances.every(
      (i) =>
        object(i) &&
        string(i.instance_id) &&
        string(i.snapshot_version) &&
        string(i.checksum) &&
        string(i.last_seen) &&
        string(i.last_error),
    )
  )
    return invalid();
  if (
    !nullable(
      sync.received,
      (v) =>
        object(v) &&
        string(v.snapshot_version) &&
        string(v.checksum) &&
        string(v.published_at) &&
        string(v.received_at),
    ) ||
    !nullable(
      sync.inventory,
      (v) =>
        object(v) &&
        string(v.id) &&
        string(v.source) &&
        integer(v.sequence) &&
        integer(v.revision),
    ) ||
    !nullable(
      sync.directory_receipt,
      (v) =>
        object(v) &&
        string(v.snapshot_id) &&
        string(v.source) &&
        integer(v.sequence) &&
        integer(v.resource_revision) &&
        string(v.checksum) &&
        string(v.received_at),
    )
  )
    return invalid();
  if (value.pending_events !== undefined && !integer(value.pending_events))
    return invalid();
  if (
    !nullable(
      value.events,
      (v) =>
        Array.isArray(v) &&
        v.length <= 100 &&
        v.every(
          (e) =>
            object(e) &&
            string(e.event_id) &&
            string(e.path) &&
            integer(e.created_at) &&
            integer(e.delivered_at) &&
            integer(e.attempts) &&
            string(e.last_error),
        ),
    )
  )
    return invalid();
  if (
    !nullable(value.loaded_snapshot, (v) => {
      if (
        !object(v) ||
        !string(v.snapshot_version) ||
        !string(v.checksum) ||
        !string(v.published_at) ||
        !Number.isFinite(Date.parse(v.published_at)) ||
        !Array.isArray(v.items)
      )
        return false;
      const ids = new Set<string>();
      return v.items.every((i) => {
        if (
          !object(i) ||
          !string(i.resource_id) ||
          !i.resource_id ||
          ids.has(i.resource_id) ||
          !string(i.channel_id) ||
          !string(i.model_id) ||
          !string(i.model_name) ||
          !integer(i.price_tier) ||
          !string(i.quality_level) ||
          !string(i.state) ||
          !string(i.trend) ||
          typeof i.score !== "number" ||
          !Number.isFinite(i.score) ||
          i.score < 0 ||
          i.score > 100 ||
          ![
            "unknown",
            "normal",
            "circuit",
            "recovering",
            "downweight",
          ].includes(i.local_state as string)
        )
          return false;
        ids.add(i.resource_id);
        return true;
      });
    })
  )
    return invalid();
  return value as unknown as RoutingSyncStatus;
}

export interface SyncResourceRow {
  id: string;
  model: string;
  channel: string;
  channelName?: string;
  tier?: number;
  quality?: string;
  lifecycle?: string;
  trend?: string;
  score?: number;
  local: string;
  source: "routing" | "inventory";
}

export function matchesSyncResourceState(
  row: SyncResourceRow,
  filter: string,
): boolean {
  if (!filter) return true;
  if (filter === "abnormal")
    return (
      ["circuit", "recovering", "downweight"].includes(row.local) ||
      ["degraded", "bad"].includes(row.lifecycle ?? "")
    );
  if (filter === "cold")
    return ["cold", "cold_new", "cold_silent"].includes(row.lifecycle ?? "");
  return row.lifecycle === filter;
}

export function syncResourceRows(
  status?: RoutingSyncStatus,
  catalog?: ResourceCatalog,
  gatewayChannels: readonly { id: string; name: string }[] = [],
): SyncResourceRow[] {
  const channelNames = new Map(
    (catalog?.snapshot?.channels ?? []).map((channel) => [
      channel.id,
      channel.name,
    ]),
  );
  const gatewayNames = new Map(
    gatewayChannels.map((channel) => [channel.id, channel.name]),
  );
  const rows: SyncResourceRow[] = (status?.loaded_snapshot?.items ?? []).map(
    (item) => ({
      id: item.resource_id,
      model: item.model_name,
      channel: item.channel_id,
      channelName: gatewayNames.get(item.channel_id),
      tier: item.price_tier,
      quality: item.quality_level,
      lifecycle: item.state,
      trend: item.trend,
      score: item.score,
      local: item.local_state,
      source: "routing",
    }),
  );
  const seen = new Set(rows.map((row) => row.id));
  for (const item of catalog?.snapshot?.instances ?? []) {
    if (seen.has(item.id)) continue;
    rows.push({
      id: item.id,
      model:
        catalog?.placements[item.id]?.modelId ||
        item.canonicalModel ||
        item.upstreamModel,
      channel: item.channelId,
      channelName: channelNames.get(item.channelId),
      local: "unknown",
      source: "inventory",
    });
  }
  return rows;
}

export function snapshotAge(
  published: string | undefined,
  now: number,
): number | null {
  if (!published || published.startsWith("0001-")) return null;
  const timestamp = Date.parse(published);
  if (!Number.isFinite(timestamp) || timestamp > now) return null;
  return Math.floor((now - timestamp) / 1000);
}
