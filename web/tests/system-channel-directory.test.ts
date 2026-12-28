import { describe, expect, it } from "vitest";
import type { AdminChannel } from "../src/lib/api/admin";
import {
  browseSystemChannels,
  knownChannelResources,
} from "../src/lib/system-channel-directory";
const channel = (
  id: number,
  patch: Partial<AdminChannel> = {},
): AdminChannel => ({
  id,
  name: `Channel ${id}`,
  type: 1,
  key: "masked",
  key_mode: "",
  key_count: 1,
  multi_key_status: null,
  base_url: "https://upstream.invalid",
  models: "m1,m2",
  group: "default,max",
  status: 1,
  priority: 0,
  weight: 1,
  response_time: 0,
  used_quota: 0,
  created_at: 0,
  resource_state: {
    state: "partial",
    total: 2,
    enabled: 1,
    resources: [
      { model: "m1", enabled: true },
      { model: "m2", enabled: false },
    ],
  },
  ...patch,
});
describe("native channel directory", () => {
  it("uses published resources instead of unrelated metadata declarations", () => {
    const native = channel(1, { models: "undeployed-placeholder" });
    const rows = browseSystemChannels([native], "channel", "m2", "", "");
    expect(rows).toHaveLength(1);
    expect(rows[0].resources.map((row) => row.model)).toEqual(["m1", "m2"]);
    expect(
      browseSystemChannels([native], "model", "undeployed-placeholder", "", ""),
    ).toHaveLength(0);
  });
  it("keeps zero, unknown and partial resource states distinct", () => {
    expect(knownChannelResources(channel(1))).toMatchObject({
      state: "partial",
      enabled: 1,
      total: 2,
    });
    expect(
      knownChannelResources(channel(1, { resource_state: undefined })),
    ).toBeUndefined();
    expect(
      knownChannelResources(
        channel(1, {
          models: "",
          resource_state: {
            state: "closed",
            total: 0,
            enabled: 0,
            resources: [],
          },
        }),
      ),
    ).toMatchObject({ enabled: 0, total: 0 });
  });
  it.each([
    {
      state: "enabled",
      total: 2,
      enabled: 2,
      resources: [{ model: "m1", enabled: true }],
    },
    {
      state: "partial",
      total: 2,
      enabled: 1,
      resources: [
        { model: "m1", enabled: true },
        { model: "m1", enabled: false },
      ],
    },
    {
      state: "partial",
      total: 2,
      enabled: 1,
      resources: [{ model: "m1", enabled: true }, null],
    },
    {
      state: "enabled",
      total: 1,
      enabled: 1,
      resources: [{ model: "m1", enabled: false }],
    },
  ])("does not infer resources from inconsistent state %j", (state) => {
    expect(
      knownChannelResources(
        channel(1, { resource_state: state as AdminChannel["resource_state"] }),
      ),
    ).toBeUndefined();
  });
  it("searches model declarations, native ID and channel names without joining imported IDs", () => {
    const rows = [
      channel(1030),
      channel(1034, {
        name: "Video source",
        models: "video",
        resource_state: {
          state: "enabled",
          total: 1,
          enabled: 1,
          resources: [{ model: "video", enabled: true }],
        },
      }),
    ];
    expect(
      browseSystemChannels(rows, "channel", "1034 video", "", "").map(
        (row) => row.channel?.id,
      ),
    ).toEqual([1034]);
    expect(
      browseSystemChannels(rows, "channel", "m2", "max", "partial"),
    ).toHaveLength(1);
    expect(browseSystemChannels(rows, "channel", "", "other", "")).toHaveLength(
      0,
    );
  });
  it("groups actual model resources across channels and preserves unknown statuses", () => {
    const result = browseSystemChannels(
      [channel(1), channel(2, { resource_state: undefined })],
      "model",
      "",
      "",
      "",
    );
    expect(result.map((row) => row.name)).toEqual(["m1", "m2"]);
    expect(result[0].resources).toHaveLength(2);
    expect(result[0].summary).toBeUndefined();
    expect(
      browseSystemChannels([channel(1)], "model", "m1", "", "partial")[0]
        .summary,
    ).toEqual({ enabled: 1, total: 1 });
  });
  it("retains empty channels and refuses unsafe numeric identities", () => {
    expect(
      browseSystemChannels(
        [
          channel(1, {
            models: "",
            resource_state: {
              state: "closed",
              total: 0,
              enabled: 0,
              resources: [],
            },
          }),
        ],
        "channel",
        "",
        "",
        "closed",
      )[0].summary,
    ).toEqual({ enabled: 0, total: 0 });
    expect(
      browseSystemChannels(
        [channel(Number.MAX_SAFE_INTEGER + 1)],
        "channel",
        "",
        "",
        "",
      ),
    ).toHaveLength(0);
  });
  it("uses published upstream aliases and resource groups without expanding channel defaults", () => {
    const mapped = channel(10, {
      models: "upstream-one,upstream-two",
      group: "unpublished-default",
      resource_state: {
        state: "enabled",
        total: 2,
        enabled: 2,
        resources: [
          {
            model: "public-one",
            enabled: true,
            upstream_models: ["upstream-one"],
            groups: ["default"],
          },
          {
            model: "public-two",
            enabled: true,
            upstream_models: ["upstream-two"],
            groups: ["max"],
          },
        ],
      },
    });
    const rows = browseSystemChannels(
      [mapped],
      "channel",
      "upstream-one",
      "default",
      "",
    );
    expect(rows[0].resources).toMatchObject([
      {
        model: "public-one",
        upstreamModels: ["upstream-one"],
        groups: ["default"],
      },
    ]);
    expect(rows[0].groups).toEqual(["default", "max"]);
    expect(
      browseSystemChannels([mapped], "model", "upstream-two", "default", ""),
    ).toEqual([]);
    expect(
      browseSystemChannels([mapped], "model", "public-two", "max", "")[0]
        .groups,
    ).toEqual(["max"]);
  });
  it("does not guess missing or malformed mapping metadata from unrelated imported resources", () => {
    const old = channel(1);
    expect(
      browseSystemChannels([old], "channel", "", "", "")[0].resources[0]
        .upstreamModels,
    ).toBeUndefined();
    old.resource_state!.resources[0].upstream_models = [" "];
    expect(
      browseSystemChannels([old], "channel", "", "", "")[0].resources[0]
        .upstreamModels,
    ).toBeUndefined();
  });
});
