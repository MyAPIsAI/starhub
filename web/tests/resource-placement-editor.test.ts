import { describe, expect, it } from "vitest";
import type { ResourceInstance } from "../src/config/models";
import type { ModelMeta } from "../src/lib/api/plaza-meta";
import type { ServiceGroupCatalog } from "../src/lib/service-group-config";
import {
  compatibleResourceModel,
  resourceGroupOptions,
} from "../src/lib/resource-placement-editor";
import { emptyModelMetadata } from "../src/lib/model-metadata";

const resource: ResourceInstance = {
  id: "one",
  channelId: "source",
  upstreamModel: "upstream",
  canonicalModel: "model",
  protocols: ["OpenAI"],
  capabilities: ["video"],
  contextLength: 0,
  region: "",
  status: "available",
  latencyMs: 0,
  allowedGroups: ["default"],
};
const catalog = {
  groups: [],
  group_ratios: { default: 1, other: 1 },
  overview: {},
} as unknown as ServiceGroupCatalog;

describe("instance placement constraints", () => {
  it("keeps legacy priced groups while respecting explicit source scope", () => {
    expect(
      resourceGroupOptions(resource, catalog, true, true).map((row) => [
        row.id,
        row.reason,
      ]),
    ).toEqual([
      ["default", undefined],
      ["other", "scope"],
    ]);
    expect(
      resourceGroupOptions(
        { ...resource, allowedGroups: [] },
        catalog,
        true,
        true,
      ).every((row) => row.reason === "scope"),
    ).toBe(true);
    expect(
      resourceGroupOptions(
        { ...resource, allowedGroups: undefined },
        catalog,
        true,
        true,
      ).every((row) => !row.reason),
    ).toBe(true);
  });
  it("blocks adding groups when the source, mapping, group status or price is unavailable", () => {
    expect(resourceGroupOptions(resource, catalog, false, true)[0].reason).toBe(
      "unmapped",
    );
    expect(resourceGroupOptions(resource, catalog, true, false)[0].reason).toBe(
      "unavailable",
    );
    expect(
      resourceGroupOptions(
        resource,
        { ...catalog, group_ratios: { default: 0 }, groups: [] },
        true,
        true,
      )[0].reason,
    ).toBe("unpriced");
    expect(
      resourceGroupOptions(
        resource,
        {
          ...catalog,
          groups: [
            { group_id: "default", name: "Disabled", enabled: false } as never,
          ],
        },
        true,
        true,
      )[0].reason,
    ).toBe("disabled");
  });
  it("allows matching concrete model types and rejects other modalities or routing aliases", () => {
    const model: ModelMeta = {
      ...emptyModelMetadata(),
      model: "video-model",
      model_type: "video",
    };
    expect(compatibleResourceModel(resource, model)).toBe(true);
    expect(
      compatibleResourceModel(resource, { ...model, model_type: "text" }),
    ).toBe(false);
    expect(
      compatibleResourceModel(resource, { ...model, model: "myapis-auto" }),
    ).toBe(false);
    expect(
      compatibleResourceModel(resource, {
        ...model,
        model_type: "",
        tags: "video",
      }),
    ).toBe(true);
    expect(
      compatibleResourceModel(
        { ...resource, capabilities: ["text", "vision"] },
        { ...model, model_type: "text" },
      ),
    ).toBe(true);
  });
});
