import type { ResourceChannel, ResourceInstance } from "../config/models";

export type ResourceInventoryMode = "model" | "channel";

export interface ResourceInventoryGroup {
  id: string;
  name: string;
  rows: ResourceInstance[];
}

export function groupResourceInventory(
  mode: ResourceInventoryMode,
  rows: ResourceInstance[],
  channels: ResourceChannel[],
  includeEmptyChannels = false,
): ResourceInventoryGroup[] {
  const groups = new Map<string, ResourceInventoryGroup>();
  if (mode === "channel") {
    const present = new Set(rows.map((row) => row.channelId));
    for (const channel of channels) {
      if (includeEmptyChannels || present.has(channel.id))
        groups.set(channel.id, {
          id: channel.id,
          name: channel.name,
          rows: [],
        });
    }
  }
  for (const row of rows) {
    const id = mode === "model" ? row.canonicalModel : row.channelId;
    let group = groups.get(id);
    if (!group) {
      group = { id, name: id, rows: [] };
      groups.set(id, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}
