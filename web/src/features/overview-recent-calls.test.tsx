import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { OverviewRecentCalls } from "./overview-recent-calls";
import type { LogRow } from "../lib/api/usage";

const row: LogRow = {
  id: 7,
  user_id: 1,
  token_id: 1,
  token_name: "fixture",
  channel_id: 1,
  model: "deepseek-chat",
  actual_model: "deepseek-chat",
  requested_model: "myapis-auto",
  request_group: "historical-custom",
  prompt_tokens: 1,
  completion_tokens: 2,
  quota: 0,
  quota_nano: "1",
  unfunded_quota: 0,
  used_channels: "1",
  duration_ms: 100,
  status: 1,
  created_at: 1796112000,
};
const render = (rows: LogRow[]) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <OverviewRecentCalls rows={rows} text={(_zh, en) => en} />
    </MemoryRouter>,
  );

describe("overview recent calls presentation", () => {
  it("shows seven recorded calls, six columns, historical groups and exact small charges", () => {
    const html = render(
      Array.from({ length: 8 }, (_, index) => ({ ...row, id: index + 1 })),
    );
    expect(html.match(/scope="col"/g)).toHaveLength(6);
    expect(html.match(/<time /g)).toHaveLength(7);
    expect(html).toContain("historical-custom");
    expect(html).toContain("/console/usage/logs?trace=log_1");
    expect(html).toContain("&lt;$0.000001");
    expect(html).not.toContain("trace=log_8");
  });
  it("does not invent a historical group or label ordinary model aliases as automatic", () => {
    const html = render([
      { ...row, request_group: "", requested_model: "model-alias" },
    ]);
    expect(html).toContain("overview-group-unknown");
    expect(html).not.toContain("overview-auto-badge");
    expect(html).not.toContain('data-group="custom"');
    expect(render([row])).toContain("overview-auto-badge");
  });
  it("distinguishes errors, cancellation and unknown outcomes without exposing error markup", () => {
    const html = render([
      { ...row, status: 2, error_code: "key_expired<script>" },
      { ...row, id: 8, status: 3 },
      { ...row, id: 9, status: 0 },
    ]);
    expect(html).toContain("key_expired&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Cancelled");
    expect(html).toContain("Unknown status");
    expect(html).not.toContain("is-success");
  });
});
