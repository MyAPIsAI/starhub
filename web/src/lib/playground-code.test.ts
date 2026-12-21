import { describe, expect, it } from "vitest";
import ts from "typescript";
import { buildRelayRequest } from "./gateway-request";
import { buildPlaygroundCode } from "./playground-code";
import { defaultDemoRequest, type DemoProtocol } from "./request-contract";

describe("playground request code", () => {
  const cases = (
    ["OpenAI", "Anthropic", "Responses", "Gemini"] as DemoProtocol[]
  ).flatMap((protocol) =>
    [false, true].map((stream) => ({ protocol, stream })),
  );
  it.each(cases)(
    "exports the actual $protocol payload with stream=$stream",
    ({ protocol, stream }) => {
      const request = {
        ...defaultDemoRequest("fixture/model"),
        protocol,
        stream,
        chainId: "chain-1",
        sessionId: "session-1",
        messages: [
          { role: "system" as const, content: "Be precise." },
          { role: "user" as const, content: '中文 "quotes"\nالعربية \\ path' },
        ],
      };
      const original = structuredClone(request);
      const actual = buildRelayRequest(request);
      const json = buildPlaygroundCode(request, "json");
      const expected = JSON.parse(actual.init.body);
      expect(JSON.parse(json)).toEqual(expected);
      const python = buildPlaygroundCode(
        request,
        "python",
        "https://gateway.test/prefix/v1/",
      );
      const pythonBody = python.match(/^payload = json.loads\((.*)\)$/m)![1];
      expect(JSON.parse(JSON.parse(pythonBody))).toEqual(expected);
      expect(python).toContain('os.environ["MYAPIS_API_KEY"]');
      const node = buildPlaygroundCode(request, "node");
      const nodeBody = node.slice(
        node.indexOf("const payload = ") + 16,
        node.indexOf(";\nconst response"),
      );
      expect(JSON.parse(nodeBody)).toEqual(expected);
      const parsed = ts.createSourceFile(
        "request.mjs",
        node,
        ts.ScriptTarget.ESNext,
        true,
        ts.ScriptKind.JS,
      );
      expect(
        (parsed as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics,
      ).toEqual([]);
      const curl = buildPlaygroundCode(request, "curl");
      expect(curl.includes("--no-buffer")).toBe(stream);
      for (const source of [curl, python, node]) {
        expect(source).toContain("MYAPIS_API_KEY");
        expect(source).toContain("X-MyAPIs-Chain-Id");
        expect(source).toContain("X-Session-Id");
        expect(source).toContain(
          protocol === "Gemini"
            ? "x-goog-api-key"
            : protocol === "Anthropic"
              ? "x-api-key"
              : "Authorization",
        );
      }
      expect(python).toContain("https://gateway.test/prefix" + actual.endpoint);
      expect(request).toEqual(original);
      if (protocol === "Anthropic") {
        expect(expected.system).toBe("Be precise.");
        expect(expected.messages).toHaveLength(1);
      } else if (protocol === "Responses") {
        expect(expected.input).toHaveLength(2);
        expect(expected.max_output_tokens).toBe(request.max_tokens);
      } else if (protocol === "Gemini") {
        expect(expected.systemInstruction.parts[0].text).toBe("Be precise.");
        expect(expected.contents[0].parts[0].text).toBe(
          request.messages[1].content,
        );
      } else expect(expected.messages).toEqual(request.messages);
    },
  );
  it("quotes shell metacharacters without substituting message content or credentials", () => {
    const request = {
      ...defaultDemoRequest("model'name"),
      chainId: "quoted' $(command)",
      messages: [
        {
          role: "user" as const,
          content: '\' $(command) "MYAPIS_API_KEY" </code>\n',
        },
      ],
    };
    const curl = buildPlaygroundCode(request, "curl");
    expect(curl).toContain("'\"'\"'");
    expect(curl).toContain("--data-binary '");
    expect(JSON.parse(buildPlaygroundCode(request, "json")).messages).toEqual(
      request.messages,
    );
    const pythonBody = buildPlaygroundCode(request, "python").match(
      /^payload = json.loads\((.*)\)$/m,
    )![1];
    expect(JSON.parse(JSON.parse(pythonBody)).messages).toEqual(
      request.messages,
    );
  });
});
