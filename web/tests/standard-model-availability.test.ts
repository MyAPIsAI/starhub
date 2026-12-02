import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet } from "../src/lib/api/http";
import { loadStandardModelAvailability } from "../src/lib/standard-model-availability";
vi.mock("../src/lib/api/http", () => ({ apiGet: vi.fn() }));
const get = vi.mocked(apiGet);
afterEach(() => vi.resetAllMocks());
const row = (id: string) => ({
  id,
  available_groups: ["default"],
  channel_count: 1,
  is_available: true,
});
describe("batched model availability", () => {
  it("loads every server page and accepts an empty catalog", async () => {
    get.mockResolvedValueOnce({
      total: 101,
      page: 1,
      page_size: 100,
      items: Array.from({ length: 100 }, (_, i) => row(`model-${i}`)),
    });
    get.mockResolvedValueOnce({
      total: 101,
      page: 2,
      page_size: 100,
      items: [row("__proto__")],
    });
    const signal = new AbortController().signal;
    const data = await loadStandardModelAvailability(signal);
    expect(Object.keys(data)).toHaveLength(101);
    expect(data.__proto__.channel_count).toBe(1);
    expect(get).toHaveBeenLastCalledWith(
      "/api/plaza/models?page=2&page_size=100",
      signal,
    );
    get.mockResolvedValueOnce({ total: 0, page: 1, page_size: 100, items: [] });
    expect(
      Object.keys(await loadStandardModelAvailability(signal)),
    ).toHaveLength(0);
  });
  it.each([
    { total: 1, page: 1, page_size: 100, items: [] },
    { total: 1, page: 2, page_size: 100, items: [row("a")] },
    { total: 2, page: 1, page_size: 100, items: [row("a"), row("a")] },
    {
      total: 1,
      page: 1,
      page_size: 100,
      items: [{ ...row("a"), channel_count: -1 }],
    },
    {
      total: 1,
      page: 1,
      page_size: 100,
      items: [{ ...row("a"), available_groups: null }],
    },
    { total: 100001, page: 1, page_size: 100, items: [] },
  ])("rejects incomplete or invalid server catalogs", async (value) => {
    get.mockResolvedValueOnce(value);
    await expect(
      loadStandardModelAvailability(new AbortController().signal),
    ).rejects.toThrow();
  });
  it("rejects a changed total rather than exposing partial availability", async () => {
    get.mockResolvedValueOnce({
      total: 101,
      page: 1,
      page_size: 100,
      items: Array.from({ length: 100 }, (_, i) => row(String(i))),
    });
    get.mockResolvedValueOnce({
      total: 100,
      page: 2,
      page_size: 100,
      items: [],
    });
    await expect(
      loadStandardModelAvailability(new AbortController().signal),
    ).rejects.toThrow();
  });
});
