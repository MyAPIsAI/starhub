import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiGet } from "./http";
import { useLogs } from "./usage";

const identity = [2, 1, "current-group", 100] as const;
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => options,
}));
vi.mock("../system-access", () => ({
  useSessionQueryIdentity: () => identity,
}));
vi.mock("./http", () => ({ apiGet: vi.fn() }));
const query = (scope?: "mine") =>
  useLogs(1, 7, scope) as unknown as {
    queryKey: unknown[];
    queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
  };
const signal = new AbortController().signal;
beforeEach(() => vi.mocked(apiGet).mockReset());

describe("overview log ownership", () => {
  it("scopes the seven recent calls to the current account, including for Root", async () => {
    const result = { items: [{ user_id: 1 }] };
    vi.mocked(apiGet).mockResolvedValue(result);
    expect(await query("mine").queryFn({ signal })).toBe(result);
    expect(apiGet).toHaveBeenCalledWith(
      "/api/log?p=1&page_size=7&scope=mine",
      signal,
    );
    expect(query("mine").queryKey).toEqual(["logs", identity, 1, 7, "mine"]);
  });
  it("rejects a response containing another account or unconfirmed ownership", async () => {
    for (const result of [
      { items: [{ user_id: 999 }] },
      { items: [{ user_id: 1 }, { user_id: 999 }] },
      { items: [{}] },
      { items: null },
    ]) {
      vi.mocked(apiGet).mockResolvedValue(result);
      await expect(query("mine").queryFn({ signal })).rejects.toThrow(
        "ownership",
      );
    }
  });
  it("preserves the existing unscoped request and its cache identity", async () => {
    const result = { items: [{ user_id: 999 }] };
    vi.mocked(apiGet).mockResolvedValue(result);
    expect(await query().queryFn({ signal })).toBe(result);
    expect(apiGet).toHaveBeenCalledWith("/api/log?p=1&page_size=7", signal);
    expect(query().queryKey).toEqual(["logs", identity, 1, 7]);
  });
});
