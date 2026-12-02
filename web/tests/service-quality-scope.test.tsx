import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, afterEach } from "vitest";
import ServiceQuality from "../src/features/service-quality";
import {
  useSystemAccess,
  sessionQueryIdentity,
} from "../src/lib/system-access";
import { readContracts } from "../src/features/quality-contracts";
import "../src/i18n";
vi.mock("../src/lib/system-access", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/lib/system-access")>();
  return {
    ...actual,
    useSessionQueryIdentity: () =>
      actual.sessionQueryIdentity(actual.useSystemAccess.getState()),
  };
});
vi.mock("../src/lib/preferences", () => ({
  usePreferences: Object.assign(
    (selector: (s: { language: string }) => unknown) =>
      selector({ language: "en" }),
    { getState: () => ({ language: "en" }) },
  ),
}));
afterEach(() => useSystemAccess.getState().setSession(null));
describe("live quality and immutable contracts", () => {
  it.each([1, 10, 100])(
    "role %s cannot select another owner through legacy URL parameters",
    (role) => {
      useSystemAccess.getState().setSession({ id: 7, group: "default", role });
      const identity = sessionQueryIdentity(useSystemAccess.getState());
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
      });
      const now = new Date(),
        from = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000,
        until = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) / 1000;
      client.setQueryData(["quality-contracts", identity, from, until], []);
      const html = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            {
              initialEntries: [
                "/console/quality?view=admin&customer=99&unit=sq-0",
              ],
            },
            createElement(ServiceQuality),
          ),
        ),
      );
      expect(html).toContain("No published contracts in this window");
      expect(html).not.toContain("sq-contract");
      expect(html).not.toContain("Pro ·");
      const queries = client.getQueryCache().getAll();
      expect(queries.some((q) => q.queryKey[0] === "service-quality")).toBe(
        false,
      );
      expect(
        queries.filter((q) => q.queryKey[0] === "quality-contracts")[0]
          .queryKey[1],
      ).toEqual(identity);
      client.clear();
    },
  );
  it("rejects malformed or cross-window contract responses", () => {
    expect(() =>
      readContracts(
        { schema: "quality_contracts_v1", from: 1, until: 2, rows: [] },
        1,
        3,
      ),
    ).toThrow();
    expect(() =>
      readContracts(
        {
          schema: "quality_contracts_v1",
          from: 1,
          until: 2,
          rows: [{ contract: { id: 1 } }],
        },
        1,
        2,
      ),
    ).toThrow();
    expect(
      readContracts(
        { schema: "quality_contracts_v1", from: 1, until: 2, rows: [] },
        1,
        2,
      ),
    ).toEqual([]);
  });
});
