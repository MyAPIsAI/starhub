import { describe, expect, it } from "vitest";
import { readAccountActivity, type AccountActivity } from "./account-activity";
import { validActivityDates } from "../features/account-activity-filters";
const data: AccountActivity = {
  user_id: 2,
  tab: "keys",
  page: 1,
  page_size: 20,
  total: 1,
  items: [
    {
      id: 7,
      user_id: 2,
      name: "fixture",
      group: "default",
      status: 1,
      expired_time: -1,
      amount_nano: "9007199254740993",
    },
  ],
  concurrency_limit: 50,
  concurrency_scope: "platform_per_account",
  concurrency_editable: false,
};
describe("account activity scope", () => {
  it("retains exact money and true concurrency metadata", () => {
    expect(readAccountActivity(data, 2, "keys", 1)).toBe(data);
    expect(
      readAccountActivity({ ...data, concurrency_limit: 0 }, 2, "keys", 1)
        .concurrency_limit,
    ).toBe(0);
  });
  it("rejects foreign owners, stale pages and malformed financial fields", () => {
    for (const change of [
      { user_id: 3 },
      { page: 2 },
      { tab: "logs" as const },
      { concurrency_editable: true },
      { items: [{ ...data.items[0], user_id: 3 }] },
      { items: [{ ...data.items[0], amount_nano: "1.5" }] },
    ])
      expect(() =>
        readAccountActivity(
          { ...data, ...change } as AccountActivity,
          2,
          "keys",
          1,
        ),
      ).toThrow();
  });
  it("accepts an empty retained page without inventing records", () =>
    expect(
      readAccountActivity({ ...data, total: 0, items: [] }, 2, "keys", 1).items,
    ).toEqual([]));
  it("validates UTC inclusive calendar dates without accepting rollover", () => {
    expect(validActivityDates("2026-11-30", "2026-11-30")).toBe(true);
    expect(validActivityDates("2024-02-29", "")).toBe(true);
    for (const [from, to] of [
      ["2026-02-30", ""],
      ["2026-12-02", "2026-12-01"],
      ["1969-12-31", ""],
      ["", "bad"],
    ])
      expect(validActivityDates(from, to)).toBe(false);
  });
  it("rejects malformed optional activity metadata before rendering", () => {
    for (const extra of [
      { session_id: "credential" },
      { token_name: {} },
      { prompt_tokens: 9007199254740992 },
      { completion_tokens: "-1" },
      { duration_ms: -1 },
      { operation_id: {} },
    ])
      expect(() =>
        readAccountActivity(
          {
            ...data,
            items: [{ ...data.items[0], ...extra }],
          } as AccountActivity,
          2,
          "keys",
          1,
        ),
      ).toThrow();
  });
});
