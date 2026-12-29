import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccessCenter from "./access-center";
import type { PreviewRequestLike } from "../lib/api/usage";
import type { TokenChoices } from "../lib/api/token-choices";

vi.mock("../lib/api/token-choices", () => ({
  useTokenChoices: () => ({
    data: {
      revision: "a".repeat(64),
      choices: [
        {
          group: "standard",
          model: "gpt-4.1",
          protocols: fixture.responsesConfirmed
            ? ["OpenAI", "Anthropic", "Responses"]
            : ["OpenAI", "Anthropic"],
          responses_status: fixture.responsesStatus,
        },
      ],
    },
    isError: false,
  }),
}));

const fixture = vi.hoisted(() => ({
  smartAccess: true,
  active: true,
  responsesConfirmed: false,
  responsesStatus:
    undefined as TokenChoices["choices"][number]["responses_status"],
  rows: [] as PreviewRequestLike[],
}));
vi.mock("../lib/api/key-adapter", () => ({
  useBackendKeys: () => ({
    keys: [
      {
        id: "review",
        name: "Review key",
        tier: "standard",
        type: "client",
        model: "gpt-4.1",
        modelAccess: "all",
        keySecret: "sk-review******mask",
        smartAccess: fixture.smartAccess,
        active: fixture.active,
      },
    ],
  }),
}));
vi.mock("../lib/api/usage", () => ({
  useBackendRequests: () => ({ rows: fixture.rows }),
}));

function render(model: string, protocol = "") {
  const params = new URLSearchParams({ model });
  if (protocol) params.set("protocol", protocol);
  return renderToStaticMarkup(
    createElement(MemoryRouter, {
      initialEntries: [`/console/connect?${params}`],
      children: createElement(AccessCenter),
    }),
  );
}

describe("connection links respect authorized smart options", () => {
  it("offers a direct full-key read without requesting an account password", () => {
    const html = render("gpt-4.1");
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('id="connect-password"');
  });
  beforeEach(() => {
    fixture.smartAccess = true;
    fixture.active = true;
    fixture.responsesConfirmed = false;
    fixture.responsesStatus = undefined;
    fixture.rows = [];
  });
  it.each(["myapis-auto", "veyra-auto"])(
    "selects a compatible key and exports canonical configuration for %s",
    (model) => {
      const html = render(model);
      expect(html).toContain('value="review" selected=""');
      expect(html).toContain('value="myapis-auto" selected=""');
      expect(html).toContain("export OPENAI_MODEL=&#x27;myapis-auto&#x27;");
      expect(html).toContain("打开调试台");
      expect(html).toContain("测试连接");
      expect(html).not.toContain("export OPENAI_API_KEY=&#x27;sk-review");
    },
  );
  it.each(["myapis-auto", "veyra-auto"])(
    "does not select a key without smart permission for %s",
    (model) => {
      fixture.smartAccess = false;
      expect(render(model)).not.toContain("export OPENAI_MODEL=");
    },
  );
  it("does not select an inactive key through an alias", () => {
    fixture.active = false;
    expect(render("myapis-auto")).not.toContain("export OPENAI_MODEL=");
  });
  function request(
    overrides: Partial<PreviewRequestLike> = {},
  ): PreviewRequestLike {
    return {
      trace_id: "log_7",
      time: "2026-10-28T00:00:00Z",
      model: "gpt-4.1",
      actual_model: "gpt-4.1",
      requested_model: "myapis-auto",
      protocol: "OpenAI",
      vendor: "OpenAI",
      status: "success",
      cost_nano: "123000",
      duration_ms: 100,
      key_id: "review",
      input_tokens: 1,
      output_tokens: 1,
      error_code: "",
      error_message: "",
      ...overrides,
    };
  }
  it.each(["myapis-auto", "veyra-auto"])(
    "matches the opposite historical entry for %s",
    (model) => {
      fixture.rows = [
        request({
          requested_model:
            model === "myapis-auto" ? "veyra-auto" : "myapis-auto",
        }),
      ];
      expect(render(model)).toMatch(
        /同协议成功调用|A matching API request succeeded/,
      );
      expect(render(model)).toContain("trace=log_7");
    },
  );
  it.each([
    { protocol: undefined },
    { protocol: "Anthropic" as const },
    { key_id: "other" },
    { requested_model: "myapis-auto-preview" },
  ])("does not verify mismatched or unknown metadata: %j", (overrides) => {
    fixture.rows = [request(overrides)];
    expect(render("myapis-auto")).not.toContain("trace=log_7");
  });
  it("uses the latest matching failure and does not infer that it was free", () => {
    fixture.rows = [
      request({ status: "failed", outcome: "cancelled" }),
      request({ trace_id: "log_6" }),
    ];
    const html = render("veyra-auto");
    expect(html).toContain("trace=log_7");
    expect(html).not.toMatch(/同协议成功调用|A matching API request succeeded/);
    expect(html).toMatch(/实际费用|actual charge/);
    expect(html).not.toContain("without charge");
  });
  it("does not verify a disabled key using older successful calls", () => {
    fixture.active = false;
    fixture.rows = [request()];
    expect(render("myapis-auto")).not.toContain("trace=log_7");
  });
  it.each([
    ["unverified", "Responses（响应接口）尚未验证", "运行 Responses 连接测试"],
    [
      "unsupported",
      "渠道已确认不支持 Responses（响应接口）",
      "配置支持 Responses 的渠道",
    ],
    [undefined, "此密钥没有可用的 Codex 模型", "请检查渠道协议"],
  ] as const)("shows the Codex status for %s", (state, title, detail) => {
    fixture.responsesStatus = state;
    const html = render("gpt-4.1", "Responses");
    expect(html).toContain(title);
    expect(html).toContain(detail);
    if (state) expect(html).toContain("所选模型 <bdi>gpt-4.1</bdi>");
    expect(html).not.toContain("wire_api =");
  });
  it("generates Codex TOML once Responses is available", () => {
    fixture.responsesConfirmed = true;
    expect(render("gpt-4.1", "Responses")).toContain(
      "wire_api = &quot;responses&quot;",
    );
  });
});
