import type { ResourceInstance } from "../config/models";
import type { ModelMeta } from "./api/plaza-meta";
import type { ServiceGroupCatalog } from "./service-group-config";

export function resourceModelType(resource: ResourceInstance) {
  const capabilities = new Set<string>(resource.capabilities);
  return (
    ["video", "image", "audio", "embedding", "rerank"].find((type) =>
      capabilities.has(type),
    ) ?? "text"
  );
}

export function compatibleResourceModel(
  resource: ResourceInstance,
  model: ModelMeta,
) {
  const tags = model.tags.split(",").map((tag) => tag.trim());
  const type =
    model.model_type ||
    ["video", "image", "audio", "embedding", "rerank"].find((value) =>
      tags.includes(value),
    ) ||
    "text";
  return (
    type === resourceModelType(resource) &&
    !["myapis-auto", "veyra-auto"].includes(model.model)
  );
}

export function resourceGroupOptions(
  resource: ResourceInstance,
  catalog: ServiceGroupCatalog,
  mapped: boolean,
  available: boolean,
) {
  const definitions = new Map(
    catalog.groups.map((group) => [group.group_id, group]),
  );
  return [
    ...new Set([...definitions.keys(), ...Object.keys(catalog.group_ratios)]),
  ]
    .sort()
    .map((id) => {
      const definition = definitions.get(id);
      const reason = !available
        ? "unavailable"
        : !mapped
          ? "unmapped"
          : definition?.enabled === false
            ? "disabled"
            : !(catalog.group_ratios[id] > 0)
              ? "unpriced"
              : resource.allowedGroups && !resource.allowedGroups.includes(id)
                ? "scope"
                : undefined;
      return {
        id,
        name: definition?.name || id,
        visibility: definition?.visibility ?? "common",
        policy: catalog.overview?.[id]?.routing_policy,
        reason,
      };
    });
}
