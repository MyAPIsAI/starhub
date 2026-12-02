import { describe, expect, it } from "vitest";
import { readAccountActivity, type AccountActivity } from "./account-activity";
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
});
