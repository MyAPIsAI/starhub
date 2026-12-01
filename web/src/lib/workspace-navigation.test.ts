import { describe, expect, it } from "vitest";
import {
  managementGroups,
  navigationItemActive,
  resourceItems,
  visibleManagementGroups,
  workspaceItems,
} from "./workspace-navigation";

describe("shared workspace navigation", () => {
  it.each([1, 5, 0, 99])("does not expose management for role %s", (role) =>
    expect(visibleManagementGroups(role)).toEqual([]),
  );
  it.each([10, 100])("keeps privileged entries scoped for role %s", (role) => {
    const items = visibleManagementGroups(role).flatMap((group) => group.items);
    expect(items.some((item) => item.id === "gateway")).toBe(role === 100);
    expect(items.some((item) => item.id === "analytics")).toBe(true);
  });
  it("resolves related pages without matching unrelated prefixes", () => {
    const items = managementGroups.flatMap((group) => group.items);
    for (const item of items)
      for (const path of [item.to, ...(item.related ?? [])]) {
        expect(
          items
            .filter((candidate) => navigationItemActive(candidate, path + "/"))
            .map((candidate) => candidate.id),
        ).toEqual([item.id]);
      }
    expect(
      items.filter((item) =>
        navigationItemActive(item, "/console/system/groups-unknown"),
      ),
    ).toEqual([]);
    expect(
      workspaceItems
        .filter((item) => navigationItemActive(item, "/console/usage/logs"))
        .map((item) => item.id),
    ).toEqual(["usage"]);
    expect(resourceItems.map((item) => item.to)).toEqual([
      "/models",
      "/docs",
      "/status",
    ]);
  });
});
