import { describe, expect, it } from "vitest";
import { consoleSection, destination } from "./workspace-routes";

describe("workspace routes", () => {
  it("resolves full nested paths without silently accepting unknown children", () => {
    expect(consoleSection("/console/usage/logs")).toBe("requests");
    expect(consoleSection("/console/usage/exports/")).toBe("exports");
    expect(consoleSection("/console/billing/recharge")).toBe("billing");
    expect(consoleSection("/console/usage/unknown")).toBeNull();
    expect(consoleSection("/console/system/unknown")).toBeNull();
    expect(consoleSection("/console-other")).toBeNull();
    expect(consoleSection("/preview/console/keys")).toBe("keys");
    expect(
      consoleSection("/console/quality/qu_1F9B54Z2F8BMNATMMFFTG3FH7V"),
    ).toBe("service-quality");
    expect(consoleSection("/console/quality/qu_test/extra")).toBeNull();
  });
  it("preserves opaque query parameters and fragments", () => {
    expect(
      destination(
        { search: "?trace=a%2Fb&page=3", hash: "#detail" },
        "/console/usage/logs",
      ),
    ).toEqual({
      pathname: "/console/usage/logs",
      search: "?trace=a%2Fb&page=3",
      hash: "#detail",
    });
  });
});
