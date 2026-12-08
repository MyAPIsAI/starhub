import { describe, expect, it } from "vitest";
import {
  parseRoutingSyncStatus,
  snapshotAge,
  syncResourceRows,
  matchesSyncResourceState,
} from "../src/lib/routing-sync-observation";
import type { ResourceCatalog } from "../src/lib/resource-catalog";

const fixture = () => ({
  synchronization: {
    received: null,
    inventory: null,
    directory_receipt: null,
    serving_process: {
      instance_id: "node",
      snapshot_version: "v1",
      checksum: "sum",
      loaded_at: "2026-12-02T00:00:00Z",
      stale: false,
      last_error: "",
      last_rejected_error: "",
      last_rejected_version: "",
    },
    instances: [],
  },
  loaded_snapshot: {
    snapshot_version: "v1",
    checksum: "sum",
    published_at: "2026-12-02T00:00:00Z",
    items: [
      {
        resource_id: "resource",
        channel_id: "9",
        model_id: "model",
        model_name: "Model",
        price_tier: 4,
        quality_level: "S1",
        state: "cold",
        trend: "degraded",
        score: 0,
        local_state: "unknown",
      },
    ],
  },
  pending_events: 0,
  events: [],
});
describe("routing synchronization observations", () => {
  it("resolves names by exact source channel ID for loaded and inventory rows", () => {
    const catalog = {
      snapshot: {
        channels: [
          { id: "9", name: "Primary source" },
          { id: "09", name: "Separate source" },
        ],
        instances: [
          { id: "inventory", channelId: "09", canonicalModel: "model" },
          { id: "missing", channelId: "unknown", canonicalModel: "model" },
        ],
      },
      placements: {},
    } as unknown as ResourceCatalog;
    const rows = syncResourceRows(parseRoutingSyncStatus(fixture()), catalog, [
      { id: "9", name: "Gateway channel" },
    ]);
    expect(
      rows.map(({ id, channel, channelName }) => ({
        id,
        channel,
        channelName,
      })),
    ).toEqual([
      { id: "resource", channel: "9", channelName: "Gateway channel" },
      { id: "inventory", channel: "09", channelName: "Separate source" },
      { id: "missing", channel: "unknown", channelName: undefined },
    ]);
    expect(
      syncResourceRows(parseRoutingSyncStatus(fixture()))[0],
    ).toMatchObject({ id: "resource", channel: "9", channelName: undefined });
  });
  it("filters actual cold subtypes and publisher degradation without inventing local health", () => {
    const row = syncResourceRows(parseRoutingSyncStatus(fixture()))[0];
    for (const lifecycle of ["cold", "cold_new", "cold_silent"])
      expect(matchesSyncResourceState({ ...row, lifecycle }, "cold")).toBe(
        true,
      );
    for (const lifecycle of ["degraded", "bad"])
      expect(matchesSyncResourceState({ ...row, lifecycle }, "abnormal")).toBe(
        true,
      );
    expect(
      matchesSyncResourceState(
        { ...row, lifecycle: "hot", local: "unknown" },
        "abnormal",
      ),
    ).toBe(false);
  });
  it("keeps a loaded score of zero and an unknown local state", () => {
    const parsed = parseRoutingSyncStatus(fixture());
    expect(syncResourceRows(parsed)[0]).toMatchObject({
      score: 0,
      lifecycle: "cold",
      local: "unknown",
      source: "routing",
    });
  });
  it("accepts older servers without snapshot and event observations", () => {
    const parsed = parseRoutingSyncStatus({
      synchronization: fixture().synchronization,
    });
    expect(parsed.loaded_snapshot).toBeUndefined();
    expect(syncResourceRows(parsed)).toEqual([]);
  });
  it.each([null, {}, { synchronization: { serving_process: {} } }])(
    "rejects malformed status %j",
    (value) => expect(() => parseRoutingSyncStatus(value)).toThrow(),
  );
  it.each([-1, 101, Infinity, NaN, "90"])(
    "rejects invalid scores %s",
    (score) => {
      const value = fixture();
      Object.assign(value.loaded_snapshot.items[0], { score });
      expect(() => parseRoutingSyncStatus(value)).toThrow();
    },
  );
  it("rejects duplicate resource IDs and unsupported local states", () => {
    const value = fixture();
    value.loaded_snapshot.items.push({ ...value.loaded_snapshot.items[0] });
    expect(() => parseRoutingSyncStatus(value)).toThrow();
    value.loaded_snapshot.items.pop();
    value.loaded_snapshot.items[0].local_state = "healthy-fleet";
    expect(() => parseRoutingSyncStatus(value)).toThrow();
  });
  it("does not invent scoring or local health from an available directory entry", () => {
    const catalog = {
      snapshot: {
        instances: [
          {
            id: "only-directory",
            canonicalModel: "model",
            upstreamModel: "up",
            channelId: "source",
            status: "available",
          },
        ],
      },
      placements: {},
    } as unknown as ResourceCatalog;
    expect(syncResourceRows(undefined, catalog)[0]).toEqual({
      id: "only-directory",
      model: "model",
      channel: "source",
      local: "unknown",
      source: "inventory",
    });
  });
  it("does not duplicate a loaded resource that also exists in the inventory", () => {
    const catalog = {
      snapshot: {
        instances: [
          { id: "resource", canonicalModel: "other", channelId: "source" },
        ],
      },
      placements: {},
    } as unknown as ResourceCatalog;
    expect(
      syncResourceRows(parseRoutingSyncStatus(fixture()), catalog),
    ).toHaveLength(1);
  });
  it("treats missing, invalid and future publication dates as unknown", () => {
    const now = Date.parse("2026-12-02T00:03:00Z");
    for (const date of [
      undefined,
      "invalid",
      "0001-01-01T00:00:00Z",
      "2026-12-02T00:04:00Z",
    ])
      expect(snapshotAge(date, now)).toBeNull();
    expect(snapshotAge("2026-12-02T00:00:00Z", now)).toBe(180);
  });
});
