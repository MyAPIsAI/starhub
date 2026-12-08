import { describe, expect, it } from "vitest";
import type { ResourceInstance } from "../src/config/models";
import { groupResourceInventory } from "../src/lib/resource-inventory-browser";

const channels = [
  { id: "one", name: "Same source", enabled: true, provider: "OpenAI" },
  { id: "two", name: "Same source", enabled: false, provider: "Azure" },
  { id: "empty", name: "Empty source", enabled: true, provider: "" },
];
const resource = (
  id: string,
  channelId: string,
  canonicalModel: string,
): ResourceInstance => ({
  id,
  channelId,
  canonicalModel,
  upstreamModel: `upstream-${id}`,
  capabilities: ["text"],
  protocols: ["OpenAI"],
  contextLength: 128000,
  region: "",
  status: "available",
  latencyMs: 0,
});
const rows = [
  resource("a", "one", "model-a"),
  resource("b", "two", "model-a"),
  resource("c", "one", "model-b"),
];

describe("server inventory grouping", () => {
  it("aggregates the source canonical model across distinct channels without merging resources", () => {
    const grouped = groupResourceInventory("model", rows, channels);
    expect(grouped.map((group) => group.id)).toEqual(["model-a", "model-b"]);
    expect(grouped[0].rows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(grouped.flatMap((group) => group.rows)).toHaveLength(rows.length);
  });
  it("keeps same-named channels distinct and retains their own resources", () => {
    const grouped = groupResourceInventory("channel", rows, channels);
    expect(
      grouped.map((group) => [
        group.id,
        group.name,
        group.rows.map((row) => row.id),
      ]),
    ).toEqual([
      ["one", "Same source", ["a", "c"]],
      ["two", "Same source", ["b"]],
    ]);
  });
  it("retains empty channels only when requested and never restores filtered-out resources", () => {
    expect(
      groupResourceInventory("channel", rows, channels, true).at(-1)?.rows,
    ).toEqual([]);
    const filtered = groupResourceInventory("channel", [rows[1]], channels);
    expect(filtered.map((group) => group.id)).toEqual(["two"]);
    expect(filtered[0].rows.map((row) => row.id)).toEqual(["b"]);
    expect(groupResourceInventory("model", [], channels)).toEqual([]);
  });
  it("preserves server objects and resource identity when regrouping", () => {
    const before = structuredClone({ channels, rows });
    const grouped = groupResourceInventory("channel", rows, channels, true);
    expect(grouped[0].rows[0]).toBe(rows[0]);
    expect({ channels, rows }).toEqual(before);
  });
});
