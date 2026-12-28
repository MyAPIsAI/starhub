import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertTokenSession } from "./tokens";
import { apiGet, apiPut } from "./http";
import { useSessionQueryIdentity } from "../system-access";

export interface ChannelInstance {
  id: string;
  revision: string;
  model: string;
  upstream_model: string;
  protocol: string;
  groups: string[] | null;
  priority: number | null;
  weight: number | null;
  enabled: boolean;
}

interface InstanceCatalog {
  mode: "legacy" | "local" | "published" | "unsupported";
  configuration_revision: string;
  channel_groups: string[];
  items: ChannelInstance[];
  published?: {
    id: string;
    model: string;
    upstream_model: string;
    groups: string[];
  }[];
}

const reference = (id: unknown) =>
  typeof id === "string" && /^(0|[1-9][0-9]{0,18})$/.test(id);

function validateCatalog(catalog: InstanceCatalog): InstanceCatalog {
  if (
    !catalog ||
    !["legacy", "local", "published", "unsupported"].includes(catalog.mode) ||
    !reference(catalog.configuration_revision) ||
    !Array.isArray(catalog.channel_groups) ||
    !catalog.channel_groups.every((group) => typeof group === "string") ||
    !Array.isArray(catalog.items) ||
    (catalog.published !== undefined &&
      (!Array.isArray(catalog.published) ||
        catalog.published.some(
          (row) =>
            !row ||
            typeof row.id !== "string" ||
            !row.id ||
            typeof row.model !== "string" ||
            typeof row.upstream_model !== "string" ||
            !Array.isArray(row.groups) ||
            !row.groups.every((group) => typeof group === "string"),
        ))) ||
    catalog.items.some(
      (row) =>
        !row ||
        !reference(row.id) ||
        row.id === "0" ||
        !reference(row.revision) ||
        typeof row.model !== "string" ||
        typeof row.upstream_model !== "string" ||
        !["", "OpenAI", "Responses", "Anthropic", "Gemini"].includes(
          row.protocol,
        ) ||
        (row.groups !== null &&
          (!Array.isArray(row.groups) ||
            !row.groups.every((group) => typeof group === "string"))) ||
        (row.priority !== null && !Number.isSafeInteger(row.priority)) ||
        (row.weight !== null && !Number.isSafeInteger(row.weight)) ||
        typeof row.enabled !== "boolean",
    )
  )
    throw Error("Could not confirm the resource instance contract");
  return catalog;
}

export function useChannelInstances(channelID: number) {
  const identity = useSessionQueryIdentity();
  const queryClient = useQueryClient();
  const refreshKey = ["channel-instances", identity, channelID];
  const path = `/api/channel/${channelID}/instances`;
  const query = useQuery({
    queryKey: refreshKey,
    queryFn: async ({ signal }) =>
      validateCatalog(await apiGet<InstanceCatalog>(path, signal)),
    refetchOnMount: "always",
    retry: false,
  });
  const save = useMutation({
    mutationFn: async (request: {
      configuration_revision: string;
      initialize?: boolean;
      retire?: boolean;
      instance?: ChannelInstance;
    }) => {
      assertTokenSession(identity);
      const result = validateCatalog(
        await apiPut<InstanceCatalog>(path, request),
      );
      assertTokenSession(identity);
      if (result.mode !== "local")
        throw Error("Could not confirm the saved instances");
      return result;
    },
    onSuccess: (result) => {
      queryClient.setQueryData(refreshKey, result);
      for (const key of [
        "admin-channels",
        "channels",
        "plaza-filters",
        "plaza-models",
        "plaza-model",
        "token-choices",
        "public-status-overview",
        "resource-publication-context",
        "resource-publication-state",
      ])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  return { query, save };
}
