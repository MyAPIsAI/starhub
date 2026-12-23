import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  StandardModelTable,
  referenceDate,
  standardModelType,
} from "../src/features/standard-model-table";
import { emptyModelMetadata } from "../src/lib/model-metadata";
import {
  sessionQueryIdentity,
  useSystemAccess,
} from "../src/lib/system-access";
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
const initial = useSystemAccess.getState();
afterEach(() => useSystemAccess.setState(initial, true));

describe("standard model table projections", () => {
  it("prefers explicit display type without inventing generation from input capabilities", () => {
    expect(standardModelType("", "text")).toBe("text");
    expect(standardModelType("video,vision", "text")).toBe("text");
    expect(standardModelType("embedding", "invalid")).toBe("embedding");
  });
  it("classifies known video identifiers with missing metadata", () => {
    expect(standardModelType("", "", "doubao-seedance-2.0")).toBe("video");
    expect(standardModelType("", "", "doubao-seedance-2.5")).toBe("video");
    expect(standardModelType("", "", "sora-2")).toBe("video");
    expect(standardModelType("", "", "deepseek-v4.1-flash-1017")).toBe(
      "unknown",
    );
    expect(standardModelType("", "text", "doubao-seedance-2.0")).toBe("text");
  });
  it.each([
    ["vision,reasoning", "text"],
    ["audio,text", "audio"],
    ["image", "image"],
    ["embedding", "embedding"],
    ["video", "video"],
    ["rerank", "rerank"],
    ["future-unknown-tag", "unknown"],
    ["", "unknown"],
  ])("classifies explicit metadata %s as %s", (tags, type) =>
    expect(standardModelType(tags)).toBe(type),
  );
  it("requires a secure source and a valid verification date", () => {
    expect(
      referenceDate(
        JSON.stringify({
          source_url: "https://example.test/prices",
          retrieved_at: "2026-11-30T12:00:00Z",
        }),
      ),
    ).toBe("2026-11-30");
    for (const value of [
      "",
      "null",
      "{}",
      "bad",
      JSON.stringify({
        source_url: "javascript:alert(1)",
        retrieved_at: "2026-11-30",
      }),
      JSON.stringify({
        source_url: "https://example.test",
        retrieved_at: "bad",
      }),
    ])
      expect(referenceDate(value)).toBeUndefined();
  });
  it.each([false, true])(
    "keeps platform prices separate from official data and hides failed caches: %s",
    (failed) => {
      useSystemAccess
        .getState()
        .setSession({ id: 7, role: 100, group: "default" });
      const identity = sessionQueryIdentity(useSystemAccess.getState());
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
      });
      const set = (key: unknown[], value: unknown) => {
        client.setQueryData(key, value);
        if (failed)
          client
            .getQueryCache()
            .find({ queryKey: key })!
            .setState({
              status: "error",
              error: new Error("Unavailable"),
              fetchStatus: "idle",
            });
      };
      set(["server-pricing", identity], {
        input: { fixture: 0 },
        completion: { fixture: 4 },
        perRequest: {},
        expressions: {},
      });
      set(["resource-catalog", identity], {
        snapshot: {
          instances: [{ id: "instance-1", canonicalModel: "fixture" }],
        },
        placements: {},
      });
      set(["plaza-models", identity, "standard-model-availability"], {
        fixture: {
          id: "fixture",
          available_groups: ["fixture-group"],
          channel_count: 3,
          is_available: true,
        },
      });
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <StandardModelTable
              rows={[
                {
                  ...emptyModelMetadata(),
                  model: "fixture",
                  official_input_per_m: 9876,
                },
              ]}
              writable
              onSelect={() => {}}
              onEdit={() => {}}
            />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(html).not.toContain("9876");
      expect(html.includes("$0")).toBe(!failed);
      expect(html).toContain("sm-row-more-trigger");
      expect(html.includes('href="/console/system/channels">1</a>')).toBe(
        !failed,
      );
      if (failed) expect(html).not.toContain("fixture-group");
      expect(html.includes('role="alert"')).toBe(failed);
      client.clear();
    },
  );
});
