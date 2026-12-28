import type { AdminChannel } from "./api/admin";
import { channelResourceStatus } from "./channel-status";
export type DirectoryStatus = "enabled" | "partial" | "closed" | "unknown";
export type DirectoryResource = {
  channel: AdminChannel;
  model: string;
  enabled?: boolean;
  upstreamModels?: string[];
  groups?: string[];
};
export type DirectoryRow = {
  key: string;
  name: string;
  channel?: AdminChannel;
  resources: DirectoryResource[];
  groups: string[];
  summary?: { enabled: number; total: number };
  status: DirectoryStatus;
};
export const channelGroups = (channel: AdminChannel) => [
  ...new Set(
    channel.group
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];
const identifiers = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.every(
    (id) => typeof id === "string" && !!id.trim() && id === id.trim(),
  ) &&
  new Set(value).size === value.length;
export function knownChannelResources(channel: AdminChannel) {
  const state = channelResourceStatus(channel),
    rows = channel.resource_state?.resources;
  if (
    !state ||
    !Array.isArray(rows) ||
    rows.length !== channel.resource_state?.total ||
    rows.some(
      (row) =>
        !row ||
        typeof row.model !== "string" ||
        !row.model.trim() ||
        row.model !== row.model.trim() ||
        typeof row.enabled !== "boolean",
    ) ||
    new Set(rows.map((row) => row.model)).size !== rows.length ||
    rows.filter((row) => row.enabled).length !== channel.resource_state?.enabled
  )
    return undefined;
  return {
    state,
    rows,
    enabled: rows.filter((row) => row.enabled).length,
    total: rows.length,
  };
}
export function browseSystemChannels(
  channels: AdminChannel[],
  view: "channel" | "model",
  query: string,
  group: string,
  status: string,
): DirectoryRow[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const result = new Map<string, DirectoryRow>();
  for (const channel of channels) {
    if (!Number.isSafeInteger(channel.id) || channel.id <= 0) continue;
    const ids = channelGroups(channel),
      known = knownChannelResources(channel),
      current = known?.state ?? "unknown";
    if (status && current !== status) continue;
    const models = known
      ? known.rows.map((row) => row.model)
      : [
          ...new Set(
            channel.models
              .split(",")
              .map((value) => value.trim())
              .filter(Boolean),
          ),
        ];
    const states = new Map(known?.rows.map((row) => [row.model, row.enabled]));
    const details = new Map(known?.rows.map((row) => [row.model, row]));
    const resources = models.map((model) => {
      const detail = details.get(model);
      return {
        channel,
        model,
        enabled: states.get(model),
        upstreamModels: identifiers(detail?.upstream_models)
          ? detail.upstream_models
          : undefined,
        groups: identifiers(detail?.groups) ? detail.groups : undefined,
      };
    });
    const visible = resources.filter(
      (resource) => !group || (resource.groups ?? ids).includes(group),
    );
    if (group && !visible.length && (resources.length || !ids.includes(group)))
      continue;
    const matches = (model = "") =>
      terms.every((term) =>
        `${channel.name} ${channel.id} ${channel.group} ${model}`
          .toLocaleLowerCase()
          .includes(term),
      );
    if (view === "channel") {
      if (
        !matches(
          `${channel.models} ${models.join(" ")} ${resources.flatMap((resource) => resource.upstreamModels ?? []).join(" ")}`,
        )
      )
        continue;
      result.set(`channel:${channel.id}`, {
        key: `channel:${channel.id}`,
        name: channel.name,
        channel,
        resources: visible,
        groups: resources.every((resource) => resource.groups !== undefined)
          ? [...new Set(resources.flatMap((resource) => resource.groups ?? []))]
          : ids,
        summary: known && { enabled: known.enabled, total: known.total },
        status: current,
      });
    } else
      for (const resource of visible) {
        if (
          !matches(
            `${resource.model} ${resource.upstreamModels?.join(" ") ?? ""}`,
          )
        )
          continue;
        const key = `model:${resource.model}`,
          row = result.get(key) ?? {
            key,
            name: resource.model,
            resources: [],
            groups: [],
            status: "unknown" as DirectoryStatus,
          };
        row.resources.push(resource);
        row.groups = [...new Set([...row.groups, ...(resource.groups ?? ids)])];
        result.set(key, row);
      }
  }
  if (view === "model")
    for (const row of result.values()) {
      if (row.resources.every((resource) => resource.enabled !== undefined)) {
        const enabled = row.resources.filter(
            (resource) => resource.enabled,
          ).length,
          total = row.resources.length;
        row.summary = { enabled, total };
        row.status = !enabled
          ? "closed"
          : enabled === total
            ? "enabled"
            : "partial";
      }
    }
  return [...result.values()];
}
