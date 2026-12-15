import { describe, it, expect } from "vitest";
import {
  adminDestination,
  adminPaths,
  adminTabForPath,
  legacyAdminTab,
} from "./admin-routes";
describe("management route compatibility", () => {
  it("round-trips every migrated page without discarding operation parameters", () => {
    for (const [tab, path] of Object.entries(adminPaths)) {
      const selected = legacyAdminTab(
        `?tab=${tab}&create_channel=ark`,
        "#channels",
      );
      expect(adminTabForPath(path!)).toBe(tab);
      expect(
        adminDestination(selected, {
          search: `?tab=${tab}&create_channel=ark`,
          hash: "#channels",
        }),
      ).toEqual({
        pathname: path,
        search: "create_channel=ark",
        hash: "#channels",
      });
    }
  });
  it("keeps resource aliases and rejects unknown management children", () => {
    expect(legacyAdminTab("?tab=resources", "#channels")).toBe("channels");
    expect(legacyAdminTab("?tab=resources", "#regions")).toBe("configuration");
    expect(legacyAdminTab("?tab=resources", "")).toBe("pricing");
    expect(legacyAdminTab("?tab=unknown", "")).toBe("customers");
    expect(adminTabForPath("/console/system/unknown")).toBeUndefined();
  });
});
