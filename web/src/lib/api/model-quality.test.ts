import { it, expect, vi } from "vitest";
import { useModelQuality } from "./model-quality";
import { apiGet } from "./http";
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => options,
}));
vi.mock("../system-access", () => ({
  useSessionQueryIdentity: () => ["account", 7, 1],
}));
vi.mock("./http", () => ({ apiGet: vi.fn().mockResolvedValue({}) }));
it("isolates the model/group/date cache and keeps card observers lazy", async () => {
  const plan = useModelQuality(
    "vendor/model,variant",
    "max",
    "2026-12-06",
    false,
  ) as unknown as {
    queryKey: unknown[];
    enabled: boolean;
    retry: boolean;
    queryFn: (options: { signal: AbortSignal }) => Promise<unknown>;
  };
  expect(plan.queryKey).toEqual([
    "model-quality-day",
    ["account", 7, 1],
    "vendor/model,variant",
    "max",
    "2026-12-06",
  ]);
  expect(plan.enabled).toBe(false);
  expect(plan.retry).toBe(false);
  const signal = new AbortController().signal;
  await expect(plan.queryFn({ signal })).rejects.toThrow();
  const [path, receivedSignal] = vi.mocked(apiGet).mock.calls[0],
    url = new URL(path, "https://fixture.invalid");
  expect(url.searchParams.get("model")).toBe("vendor/model,variant");
  expect(url.searchParams.get("group")).toBe("max");
  expect(url.searchParams.get("date")).toBe("2026-12-06");
  expect(receivedSignal).toBe(signal);
});
