import { describe, it, expect } from "vitest";
import { requestLogQuery } from "./request-log-query";
import {
  requestDraft,
  requestPercent,
  requestShortTime,
  requestSpeed,
  requestCache,
} from "./system-request-history";
import { adaptLogRow, type LogRow } from "./api/usage";
import type { PreviewRequest } from "./product-preview";
const base: LogRow = {
  id: 1,
  user_id: 7,
  token_id: 66,
  token_name: "key",
  channel_id: 9,
  model: "test",
  prompt_tokens: 61,
  completion_tokens: 128,
  quota: 1,
  unfunded_quota: 0,
  used_channels: "9",
  duration_ms: 1660,
  status: 1,
  created_at: 1797494400,
};
describe("management request history contract", () => {
  it("preserves exact report bounds and all filters for listing and CSV", () => {
    const params = new URLSearchParams(
      "from=1797494401&until=1797494409&range=custom&start=invalid&query=%20literal_%20&status=cancelled&page=2&actual_model=&exact_group=&token_id=66&group=max&vendor=test&call_type=chat&request_mode=stream&scope=mine&admission=sent&http_status=429&failure_stage=upstream",
    );
    const query = requestLogQuery(params, "Asia/Shanghai");
    expect(query.bounds).toEqual({ from: 1797494401000, until: 1797494409000 });
    expect(Object.fromEntries(query.search)).toMatchObject({
      p: "2",
      page_size: "20",
      from: "1797494401",
      until: "1797494409",
      query: "literal_",
      actual_model: "",
      exact_group: "",
      scope: "mine",
      status: "cancelled",
      failure_stage: "upstream",
      token_id: "66",
      group: "max",
    });
  });
  it("uses the complete calendar day across daylight saving", () => {
    const query = requestLogQuery(
      new URLSearchParams("range=custom&start=2026-03-08&end=2026-03-08"),
      "America/New_York",
    );
    expect(query.bounds.until - query.bounds.from).toBe(23 * 3600000);
    expect(
      requestDraft(
        new URLSearchParams("range=today"),
        "Asia/Shanghai",
        Date.parse("2026-12-17T18:00:00Z"),
      ),
    ).toMatchObject({ start: "2026-12-18", end: "2026-12-18" });
  });
  it.each([
    "from=1",
    "from=bad&until=2",
    "range=custom&start=2026-12-18&end=2026-12-17",
  ])("rejects invalid date bounds %s", (query) => {
    expect(
      requestLogQuery(new URLSearchParams(query), "UTC").bounds.error,
    ).toBeTruthy();
  });
  it("normalizes unknown range/status/page and leaves all-time unbounded", () => {
    const query = requestLogQuery(
      new URLSearchParams("range=all&status=unknown&page=9007199254740993"),
      "UTC",
    );
    expect(query.page).toBe(1);
    expect(query.status).toBe("all");
    expect(query.search.has("from")).toBe(false);
    expect(query.search.has("until")).toBe(false);
  });
  it("keeps zero numerator distinct from missing and empty denominators", () => {
    expect(requestPercent(230, 231)).toBe("99.57%");
    expect(requestPercent(0, 231)).toBe("0%");
    expect(requestPercent(231, 231)).toBe("100%");
    for (const [n, d] of [
      [0, 0],
      [undefined, 231],
      [232, 231],
      [-1, 231],
      [1, Number.MAX_SAFE_INTEGER + 1],
    ])
      expect(requestPercent(n, d)).toBe("—");
  });
  it("formats compact times in the shared console zone", () => {
    expect(requestShortTime("2026-12-17T16:20:52Z", "Asia/Shanghai")).toBe(
      "12/18 00:20:52",
    );
    expect(requestShortTime("bad", "UTC")).toBe("—");
  });
  it("preserves exact canonical int64 references and current labels", () => {
    const row = adaptLogRow({
      ...base,
      id: 9007199254740992,
      token_id: 9007199254740992,
      channel_id: 9007199254740992,
      log_reference: "log_9007199254740993",
      token_reference: "9007199254740999",
      channel_reference: "9223372036854775807",
      owner_reference: "7",
      user_name: "root",
      channel_name: "current",
      request_group: "historical",
      request_mode: "stream",
      call_type: "chat",
    });
    expect(row).toMatchObject({
      trace_id: "log_9007199254740993",
      key_id: "9007199254740999",
      channel_id: "9223372036854775807",
      owner_reference: "7",
      owner_name: "root",
      channel_name: "current",
      key_name: "key",
      tier: "historical",
      request_mode: "stream",
      call_type: "chat",
    });
    expect(adaptLogRow({ ...base, token_id: 9007199254740992 }).key_id).toBe(
      "",
    );
  });
  it("distinguishes absent timing from measured zero and calculates streaming speed", () => {
    const row = adaptLogRow({
      ...base,
      timing_version: 1,
      response_duration_ms: 1660,
      first_content_ms: 701,
      request_mode: "stream",
    }) as PreviewRequest;
    expect(requestSpeed(row)).toBe("132.4");
    expect(requestSpeed({ ...row, output_tokens: 1 })).toBeUndefined();
    expect(requestSpeed({ ...row, ttft_ms: 1660 })).toBeUndefined();
    expect(requestSpeed({ ...row, request_mode: "nonstream" })).toBeUndefined();
    expect(requestSpeed({ ...row, duration_measured: false })).toBeUndefined();
    expect(
      adaptLogRow({
        ...base,
        timing_version: 1,
        response_duration_ms: null,
        first_content_ms: null,
      }).duration_measured,
    ).toBe(false);
    expect(
      adaptLogRow({
        ...base,
        timing_version: 1,
        response_duration_ms: 0,
        first_content_ms: 0,
      }),
    ).toMatchObject({ ttft_ms: 0, duration_measured: true });
    expect(adaptLogRow({ ...base, duration_ms: 0 }).duration_measured).toBe(
      false,
    );
  });
  it("keeps absent cache facts unknown and measured zero explicit", () => {
    const row = adaptLogRow(base) as PreviewRequest;
    expect(requestCache(row)).toBeUndefined();
    expect(requestCache({ ...row, token_billing: [] })).toEqual({
      read: 0,
      write: 0,
    });
    expect(
      requestCache({
        ...row,
        token_billing: [
          { kind: "read", tokens: 5 },
          { kind: "write", tokens: 2 },
          { kind: "5m", tokens: 3 },
          { kind: "1h", tokens: 4 },
        ],
      }),
    ).toEqual({ read: 5, write: 9 });
  });
});
