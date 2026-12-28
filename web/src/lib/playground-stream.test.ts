import { describe, expect, it } from "vitest";
import { readGatewayStream, sseEvents } from "./playground-stream";

function response(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}
describe("playground stream evidence", () => {
  it("reads Gemini usage after the finish frame and excludes thoughts", async () => {
    const frames = [
      {
        candidates: [
          {
            content: {
              parts: [{ text: "private", thought: true }, { text: "answer" }],
            },
            finishReason: "STOP",
          },
        ],
        modelVersion: "gemini",
      },
      {
        usageMetadata: {
          promptTokenCount: 7,
          candidatesTokenCount: 2,
          thoughtsTokenCount: 1,
        },
      },
    ]
      .map((data) => "data: " + JSON.stringify(data) + "\n\n")
      .join("");
    expect(
      await readGatewayStream(response(frames), "Gemini", () => {}),
    ).toEqual({
      content: "answer",
      inputTokens: 7,
      outputTokens: 3,
      actualModel: "gemini",
      complete: true,
    });
    expect(
      (
        await readGatewayStream(
          response(frames.replace("STOP", "MAX_TOKENS")),
          "Gemini",
          () => {},
        )
      ).complete,
    ).toBe(false);
    await expect(
      readGatewayStream(
        response('data: {"candidates":[]}\n\n'),
        "Gemini",
        () => {},
      ),
    ).rejects.toThrow();
  });
  it("requires matching Responses terminal type and status", async () => {
    for (const [type, status, complete] of [
      ["response.completed", "completed", true],
      ["response.completed", "failed", false],
      ["response.failed", "completed", false],
      ["response.incomplete", "incomplete", false],
    ] as const) {
      const frames =
        'data: {"type":"response.output_text.delta","delta":"answer"}\n\ndata: ' +
        JSON.stringify({
          type,
          response: {
            status,
            model: "native",
            usage: { input_tokens: 7, output_tokens: 2 },
          },
        }) +
        "\n\n";
      expect(
        await readGatewayStream(response(frames), "Responses", () => {}),
      ).toEqual({
        content: "answer",
        actualModel: "native",
        inputTokens: 7,
        outputTokens: 2,
        complete,
      });
    }
  });
  it("keeps Anthropic deltas and requires message_stop", async () => {
    const frames = [
      {
        type: "message_start",
        message: { model: "claude", usage: { input_tokens: 7 } },
      },
      {
        type: "content_block_delta",
        delta: { type: "text_delta", text: "answer" },
      },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 2 },
      },
    ]
      .map((frame) => "data: " + JSON.stringify(frame) + "\n\n")
      .join("");
    await expect(
      readGatewayStream(response(frames), "Anthropic", () => {}),
    ).rejects.toThrow("terminal event");
    expect(
      await readGatewayStream(
        response(frames + 'data: {"type":"message_stop"}\n\n'),
        "Anthropic",
        () => {},
      ),
    ).toEqual({
      content: "answer",
      actualModel: "claude",
      inputTokens: 7,
      outputTokens: 2,
      complete: true,
    });
  });
  it("decodes fragmented UTF-8, CRLF, comments and multiline data", async () => {
    const frames = [];
    for await (const frame of sseEvents(
      response(": ping\r\nevent: token\r\ndata: 世\r\ndata: 界\r\n\r\n").body!,
    ))
      frames.push(frame);
    expect(frames).toEqual([{ event: "token", data: "世\n界" }]);
  });
  it("requires explicit completion and retains real usage", async () => {
    const progress: string[] = [];
    const result = await readGatewayStream(
      response(
        'data: {"model":"actual","choices":[{"index":0,"delta":{"content":"世界"}}]}\n\ndata: {"choices":[{"index":0,"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2}}\n\ndata: [DONE]',
      ),
      "OpenAI",
      (state) => progress.push(state.content),
    );
    expect(result).toEqual({
      content: "世界",
      inputTokens: 7,
      outputTokens: 2,
      actualModel: "actual",
      complete: true,
    });
    expect(progress[0]).toBe("世界");
  });
  it("rejects early EOF, malformed data and upstream errors", async () => {
    for (const text of [
      "data: {}\n\n",
      "data: {bad}\n\n",
      'data: {"error":{"message":"rejected"}}\n\n',
      "data: [DONE]\n\n",
    ]) {
      await expect(
        readGatewayStream(response(text), "OpenAI", () => {}),
      ).rejects.toThrow();
    }
  });
  it("does not treat token-limit truncation as a complete conversation turn", async () => {
    const result = await readGatewayStream(
      response(
        'data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
      ),
      "OpenAI",
      () => {},
    );
    expect(result.complete).toBe(false);
    expect(result.truncated).toBe(true);
    expect(result.inputTokens).toBeNull();
  });
  it.each([
    [
      "OpenAI",
      'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
    ],
    [
      "Anthropic",
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\ndata: {"type":"message_stop"}\n\n',
    ],
    [
      "Gemini",
      'data: {"candidates":[{"content":{"parts":[{"text":"partial"}]},"finishReason":"MAX_TOKENS"}]}\n\n',
    ],
    [
      "Responses",
      'data: {"type":"response.output_text.delta","delta":"partial"}\n\ndata: {"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}\n\n',
    ],
  ] as const)(
    "retains terminal token-limit evidence for %s",
    async (protocol, frames) => {
      const result = await readGatewayStream(
        response(frames),
        protocol,
        () => {},
      );
      expect(result).toMatchObject({
        content: "partial",
        complete: false,
        truncated: true,
      });
    },
  );
  it("does not turn protocol errors, safety blocks or missing terminal frames into truncation", async () => {
    for (const [protocol, frames] of [
      [
        "Gemini",
        'data: {"promptFeedback":{"blockReason":"SAFETY"},"candidates":[{"finishReason":"MAX_TOKENS"}]}\n\n',
      ],
      [
        "Responses",
        'data: {"type":"response.incomplete","response":{"status":"incomplete","error":{"code":"upstream_error"},"incomplete_details":{"reason":"max_output_tokens"}}}\n\n',
      ],
      [
        "OpenAI",
        'data: {"choices":[{"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n\n',
      ],
    ] as const) {
      const result = await readGatewayStream(
        response(frames),
        protocol,
        () => {},
      );
      expect(result.complete).toBe(false);
      expect(result.truncated).not.toBe(true);
    }
    await expect(
      readGatewayStream(
        response('data: {"choices":[{"finish_reason":"length"}]}\n\n'),
        "OpenAI",
        () => {},
      ),
    ).rejects.toThrow("terminal event");
  });
});
