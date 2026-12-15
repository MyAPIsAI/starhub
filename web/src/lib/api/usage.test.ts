import { describe, expect, it } from "vitest";
import { adaptLogRow, type LogRow } from "./usage";
import {
  filterRequestHistory,
  explicitRequestBounds,
} from "../request-history";
import type { PreviewRequest } from "../product-preview";
import { serializeRequestExport } from "../request-export";

const log: LogRow = {
  id: 42,
  user_id: 7,
  token_id: 3,
  token_name: "review",
  channel_id: 9,
  model: "gpt-4.1",
  requested_model: "myapis-auto",
  prompt_tokens: 12,
  completion_tokens: 4,
  quota: 123,
  unfunded_quota: 0,
  used_channels: "9",
  duration_ms: 250,
  status: 1,
  created_at: 1793145600,
};

describe("backend log model attribution", () => {
  it("preserves exact report timestamps without applying the legacy timezone", () => {
    expect(
      explicitRequestBounds(new URLSearchParams("from=3600&until=7200")),
    ).toEqual({ from: 3600000, until: 7200000 });
    expect(explicitRequestBounds(new URLSearchParams("range=7d"))).toBeNull();
    for (const query of [
      "from=1",
      "from=2&until=1",
      "from=bad&until=2",
      "from=-1&until=2",
    ])
      expect(explicitRequestBounds(new URLSearchParams(query))?.error).toBe(
        "invalid_date",
      );
  });
  it("retains an explicit estimated task bill without inventing measured tokens", () => {
    expect(
      adaptLogRow({
        ...log,
        usage_source: "admission_estimate",
        prompt_tokens: 0,
        completion_tokens: 0,
      }),
    ).toMatchObject({
      usage_source: "admission_estimate",
      input_tokens: 0,
      output_tokens: 0,
    });
    expect(
      adaptLogRow({ ...log, usage_source: "unknown" }).usage_source,
    ).toBeUndefined();
  });
  it.each(["OpenAI", "Anthropic", "Gemini", undefined, "", "unknown"])(
    "does not infer the protocol of %s logs",
    (protocol) => {
      expect(adaptLogRow({ ...log, protocol }).protocol).toBe(
        protocol === "OpenAI" ||
          protocol === "Anthropic" ||
          protocol === "Gemini"
          ? protocol
          : undefined,
      );
    },
  );
  it.each([2, 3])("preserves charged non-success outcome %s", (status) => {
    const row = adaptLogRow({ ...log, status });
    expect(row).toMatchObject({
      status: "failed",
      outcome: status === 3 ? "cancelled" : "failed",
      cost_nano: "246000",
    });
    expect(serializeRequestExport([row as PreviewRequest], [])).toContain(
      `"${status === 3 ? "cancelled" : "failed"}","charged"`,
    );
    const filter = {
      range: "all" as const,
      start: "",
      end: "",
      query: "",
      status: status === 3 ? ("cancelled" as const) : ("failed" as const),
    };
    expect(filterRequestHistory([row as PreviewRequest], filter).rows).toEqual([
      row,
    ]);
    expect(
      filterRequestHistory([row as PreviewRequest], {
        ...filter,
        status: "success",
      }).rows,
    ).toEqual([]);
  });
  it("keeps the original routing entry while pricing and vendor use the actual model", () => {
    const row = adaptLogRow(log);
    expect(row).toMatchObject({
      model: "gpt-4.1",
      requested_model: "myapis-auto",
      actual_model: "gpt-4.1",
      vendor: "OpenAI",
      cost_nano: "246000",
      status: "success",
    });
    expect(log.requested_model).toBe("myapis-auto");
  });

  it.each([undefined, "", "gpt-4.1"])(
    "preserves the explicit-model fallback for a requested_model of %s",
    (requested_model) => {
      expect(adaptLogRow({ ...log, requested_model })).toMatchObject({
        requested_model: "gpt-4.1",
        actual_model: "gpt-4.1",
        model: "gpt-4.1",
      });
    },
  );

  it("allows the existing history search to find a backend row by either model", () => {
    const row = adaptLogRow(log) as PreviewRequest;
    for (const query of ["MYAPIS-AUTO", "gpt-4.1"]) {
      expect(
        filterRequestHistory([row], {
          range: "all",
          start: "",
          end: "",
          query,
          status: "all",
        }).rows,
      ).toEqual([row]);
    }
  });
});
