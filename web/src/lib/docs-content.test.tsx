import { createElement } from "react";
import { describe, expect, it } from "vitest";
import {
  docsContentText,
  matchesDocsSearch,
  quickstartExamples,
} from "./docs-content";

describe("documentation examples and actual article search", () => {
  it("keeps all language payloads consistent and safely quotes literal model IDs", async () => {
    const model = `vendor/O'Reilly"\\model\nvariant`,
      examples = quickstartExamples(model);
    const curl = examples[0].code;
    const quoted = curl
      .slice(curl.indexOf("  -d '") + 6, -1)
      .replaceAll("'\\''", "'");
    const payload = JSON.parse(quoted);
    expect(payload).toEqual({
      model,
      messages: [{ role: "user", content: "Hello" }],
      max_tokens: 256,
    });
    const calls: unknown[] = [];
    class FakeOpenAI {
      chat = {
        completions: {
          create: async (value: unknown) => {
            calls.push(value);
            return { choices: [{ message: { content: "Fixture" } }] };
          },
        },
      };
      constructor(options: unknown) {
        calls.push(options);
      }
    }
    const run = new (Object.getPrototypeOf(async () => {}).constructor)(
      "OpenAI",
      "process",
      "console",
      examples[2].code.replace('import OpenAI from "openai";', ""),
    );
    await run(
      FakeOpenAI,
      { env: { MYAPIS_API_KEY: "fixture-placeholder" } },
      { log: () => {} },
    );
    expect(calls[1]).toEqual(payload);
    expect(calls[0]).toMatchObject({
      baseURL: "https://api.myapis.ai/v1",
      apiKey: "fixture-placeholder",
    });
    expect(examples[1].code).toContain(`model=${JSON.stringify(model)}`);
    expect(examples[1].code).toContain('os.environ["MYAPIS_API_KEY"]');
    expect(examples[1].code).toContain("max_tokens=256");
    expect(
      examples.every(
        (e) =>
          !e.code.includes("stream=True") && !e.code.includes("stream: true"),
      ),
    ).toBe(true);
  });
  it("keeps an unavailable model an explicit placeholder in all samples", () => {
    expect(
      quickstartExamples("<MODEL_ID>").every((e) =>
        e.code.includes("<MODEL_ID>"),
      ),
    ).toBe(true);
  });
  it("indexes displayed prose, code and language labels without executing components", () => {
    const Unmounted = () => {
      throw Error("Search must not mount or execute components");
    };
    const text = docsContentText(
      createElement(
        "section",
        null,
        createElement("p", null, "在控制台核对实际调用记录"),
        createElement(Unmounted, {
          title: "配置参考",
          examples: [
            { id: "pwsh", label: "PowerShell", code: "MYAPIS_API_KEY" },
          ],
        }),
        createElement("code", null, "upstream_response_incomplete"),
      ),
    );
    expect(matchesDocsSearch("核对实际调用记录", "指南", text, [])).toBe(true);
    expect(matchesDocsSearch("powershell", "指南", text, [])).toBe(true);
    expect(
      matchesDocsSearch("upstream_response_incomplete", "指南", text, []),
    ).toBe(true);
    expect(matchesDocsSearch("配置参考", "指南", text, [])).toBe(true);
  });
  it("normalizes full-width queries without broad reverse keyword matching", () => {
    expect(matchesDocsSearch("  ＡＰＩ  KEY ", "API key", "", [])).toBe(true);
    expect(
      matchesDocsSearch("unknown API key error", "Other", "", ["api key"]),
    ).toBe(false);
    expect(matchesDocsSearch("不存在的正文", "Other", "", [])).toBe(false);
  });
});
