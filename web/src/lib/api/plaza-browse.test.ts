import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiGet } from "./http";
import {
  usePlazaModels,
  usePlazaModel,
  usePlazaFilters,
  plazaToDirectoryModel,
  type PlazaRow,
} from "./plaza";
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => options,
}));
vi.mock("../system-access", () => ({
  useSessionQueryIdentity: () => ["fixture", 7, 1],
}));
vi.mock("./http", () => ({ apiGet: vi.fn() }));
type Plan = {
  queryKey: unknown[];
  queryFn: (options: { signal: AbortSignal }) => Promise<unknown>;
  staleTime?: number;
  refetchOnMount?: string;
};
const plan = (value: unknown) => value as Plan;
beforeEach(() => vi.mocked(apiGet).mockReset());
describe("plaza browse response guards", () => {
  it("does not invent text capabilities for unknown or non-chat catalog rows", () => {
    const base = {
      tags: [],
      protocols: [],
      available_groups: [],
    } as unknown as PlazaRow;
    expect(plazaToDirectoryModel(base).capabilities).toEqual([]);
    expect(
      plazaToDirectoryModel({ ...base, model_type: "embedding" }).capabilities,
    ).not.toContain("text");
    expect(
      plazaToDirectoryModel({ ...base, model_type: "video" }).capabilities,
    ).toEqual(["video"]);
    expect(
      plazaToDirectoryModel({
        ...base,
        model_type: "text",
        tags: ["reasoning"],
      }).capabilities,
    ).toEqual(["reasoning", "text"]);
  });
  it("preserves legacy default query keys and filters", async () => {
    vi.mocked(apiGet).mockResolvedValue({
      group: "default",
      items: [],
      total: 0,
    });
    const query = plan(usePlazaModels({ q: "vendor/model,variant" }));
    expect(query.queryKey).toEqual([
      "plaza-models",
      ["fixture", 7, 1],
      { q: "vendor/model,variant" },
    ]);
    await expect(
      query.queryFn({ signal: new AbortController().signal }),
    ).resolves.toMatchObject({ group: "default" });
    expect(plan(usePlazaModel("model")).queryKey).toEqual([
      "plaza-model",
      ["fixture", 7, 1],
      "model",
    ]);
    expect(plan(usePlazaFilters()).queryKey).toEqual([
      "plaza-filters",
      ["fixture", 7, 1],
    ]);
  });
  it.each([
    { ids: "[]" },
    { ids: '["vendor/model,variant"]' },
    { call_types: "text" },
    { input_modalities: "image" },
    { output_modalities: "video" },
  ])("rejects a server that ignores new browse filters %o", async (query) => {
    vi.mocked(apiGet).mockResolvedValue({
      group: "default",
      items: [],
      total: 0,
    });
    await expect(
      plan(usePlazaModels(query)).queryFn({
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("unsupported");
  });
  it("requires the requested group for lists, details and facets", async () => {
    vi.mocked(apiGet).mockResolvedValue({
      group: "default",
      browse_controls_v1: true,
      items: [],
      total: 0,
    });
    for (const query of [
      plan(usePlazaModels({ group: "max" })),
      plan(usePlazaModel("model", "max")),
      plan(usePlazaFilters("max")),
    ])
      await expect(
        query.queryFn({ signal: new AbortController().signal }),
      ).rejects.toThrow("group was not confirmed");
  });
  it("passes literal IDs, group and cancellation, and refreshes comparison quotes", async () => {
    vi.mocked(apiGet).mockResolvedValue({
      group: "max",
      browse_controls_v1: true,
      items: [],
      total: 0,
    });
    const query = plan(
      usePlazaModels(
        { ids: '["vendor/model,variant"]', group: "max" },
        true,
        true,
      ),
    );
    const signal = new AbortController().signal;
    await query.queryFn({ signal });
    const [path, receivedSignal] = vi.mocked(apiGet).mock.calls[0];
    const url = new URL(path, "https://fixture.invalid");
    expect(url.searchParams.get("ids")).toBe('["vendor/model,variant"]');
    expect(url.searchParams.get("group")).toBe("max");
    expect(receivedSignal).toBe(signal);
    expect(query.staleTime).toBe(0);
    expect(query.refetchOnMount).toBe("always");
  });
});
