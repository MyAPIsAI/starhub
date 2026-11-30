import { describe, expect, it } from "vitest";
import { tokenBillingFacts } from "../src/lib/api/usage";

describe("cache TTL billing evidence", () => {
  it("shows disjoint classes and frozen decimal tariffs", () => {
    const facts = tokenBillingFacts(
      JSON.stringify({
        version: 1,
        usage: {
          prompt_tokens: 100,
          completion_tokens: 10,
          prompt_tokens_details: {
            cached_tokens: 20,
            cache_write_tokens: 50,
            cache_write_5m_tokens: 10,
            cache_write_1h_tokens: 30,
          },
        },
        price: { TokenRates: { cache_write_1h_per_m: "4.000000001" } },
      }),
    );
    expect(facts?.map((item) => item.tokens)).toEqual([
      30, 10, 20, 10, 10, 30, 0, 0,
    ]);
    expect(facts?.find((item) => item.kind === "1h")?.rate).toBe("4.000000001");
    expect(tokenBillingFacts("invalid")).toBeUndefined();
  });
});
