import type { DemoProtocol } from "./request-contract";

export type StreamSnapshot = {
  content: string;
  inputTokens: number | null;
  outputTokens: number | null;
  actualModel?: string;
  complete: boolean;
  truncated?: boolean;
};
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;

export async function* sseEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "",
    data: string[] = [],
    event = "";
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      if (buffer.length + data.join("\n").length > 1_048_576)
        throw Error("Stream event exceeds the display limit");
      let match: RegExpExecArray | null;
      while ((match = /\r\n|\r|\n/.exec(buffer))) {
        if (
          !chunk.done &&
          match[0] === "\r" &&
          match.index === buffer.length - 1
        )
          break;
        const line = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        if (!line) {
          if (data.length) yield { event, data: data.join("\n") };
          data = [];
          event = "";
        } else if (!line.startsWith(":")) {
          const colon = line.indexOf(":");
          const field = colon < 0 ? line : line.slice(0, colon);
          const value =
            colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (field === "data") data.push(value);
          if (field === "event") event = value;
        }
      }
      if (chunk.done) {
        // Accept a final terminal frame without a trailing blank line.
        if (buffer.startsWith("data:"))
          data.push(buffer.slice(5).replace(/^ /, ""));
        if (data.length) yield { event, data: data.join("\n") };
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readGatewayStream(
  response: Response,
  protocol: DemoProtocol,
  onProgress: (state: StreamSnapshot) => void,
): Promise<StreamSnapshot> {
  if (!["OpenAI", "Anthropic", "Responses", "Gemini"].includes(protocol))
    throw Error("Unsupported streaming protocol");
  if (
    !response.body ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  )
    throw Error("Expected an event stream");
  const state: StreamSnapshot = {
    content: "",
    inputTokens: null,
    outputTokens: null,
    complete: false,
  };
  let finishReason = "";
  let geminiFailed = false;
  let geminiBlocked = false;
  for await (const frame of sseEvents(response.body)) {
    if (protocol === "OpenAI" && frame.data === "[DONE]") {
      if (!finishReason) throw Error("Stream ended without a finish reason");
      state.complete = finishReason === "stop";
      if (finishReason === "length") state.truncated = true;
      onProgress({ ...state });
      return state;
    }
    const data = object(JSON.parse(frame.data));
    if (data.error || frame.event === "error")
      throw Error(
        typeof object(data.error).message === "string"
          ? (object(data.error).message as string)
          : "Upstream stream error",
      );
    if (protocol === "Gemini") {
      if (typeof data.modelVersion === "string")
        state.actualModel = data.modelVersion;
      const candidate = object(
        Array.isArray(data.candidates) ? data.candidates[0] : undefined,
      );
      const parts = object(candidate.content).parts;
      if (Array.isArray(parts))
        for (const part of parts) {
          const value = object(part);
          if (value.thought !== true && typeof value.text === "string")
            state.content += value.text;
        }
      const usage = object(data.usageMetadata);
      const input = count(usage.promptTokenCount),
        output = count(usage.candidatesTokenCount);
      const add = (base: number, extra: unknown) =>
        Number.isSafeInteger(base + (count(extra) ?? 0))
          ? base + (count(extra) ?? 0)
          : null;
      if (input !== null)
        state.inputTokens = add(input, usage.toolUsePromptTokenCount);
      if (output !== null)
        state.outputTokens = add(output, usage.thoughtsTokenCount);
      if (
        typeof candidate.finishReason === "string" &&
        candidate.finishReason !== "FINISH_REASON_UNSPECIFIED"
      ) {
        finishReason = candidate.finishReason;
        if (finishReason !== "STOP") geminiFailed = true;
      }
      const blocked = object(data.promptFeedback).blockReason;
      if (blocked && blocked !== "BLOCK_REASON_UNSPECIFIED") {
        finishReason = String(blocked);
        geminiFailed = true;
        geminiBlocked = true;
      }
      if (state.content.length > 4_194_304)
        throw Error("Stream response exceeds the display limit");
      onProgress({ ...state });
      continue;
    }
    if (protocol === "Responses") {
      const type = data.type ?? frame.event;
      const payload = object(data.response);
      if (typeof payload.model === "string") state.actualModel = payload.model;
      if (
        type === "response.output_text.delta" &&
        typeof data.delta === "string"
      )
        state.content += data.delta;
      if (state.content.length > 4_194_304)
        throw Error("Stream response exceeds the display limit");
      if (
        [
          "response.completed",
          "response.incomplete",
          "response.failed",
          "response.cancelled",
        ].includes(String(type))
      ) {
        const usage = object(payload.usage);
        state.inputTokens = count(usage.input_tokens);
        state.outputTokens = count(usage.output_tokens);
        state.complete =
          type === "response.completed" &&
          payload.status === "completed" &&
          !payload.error;
        if (
          type === "response.incomplete" &&
          payload.status === "incomplete" &&
          !payload.error &&
          object(payload.incomplete_details).reason === "max_output_tokens"
        )
          state.truncated = true;
        onProgress({ ...state });
        return state;
      }
      onProgress({ ...state });
      continue;
    }
    if (protocol === "Anthropic") {
      const type = data.type ?? frame.event;
      if (type === "message_start") {
        const message = object(data.message);
        if (typeof message.model === "string")
          state.actualModel = message.model;
        const usage = object(message.usage);
        state.inputTokens = count(usage.input_tokens);
        state.outputTokens = count(usage.output_tokens);
      }
      const delta = object(data.delta);
      if (
        type === "content_block_delta" &&
        delta.type === "text_delta" &&
        typeof delta.text === "string"
      )
        state.content += delta.text;
      if (type === "message_delta") {
        if (typeof delta.stop_reason === "string")
          finishReason = delta.stop_reason;
        state.outputTokens =
          count(object(data.usage).output_tokens) ?? state.outputTokens;
      }
      if (type === "message_stop") {
        if (!finishReason) throw Error("Stream ended without a finish reason");
        state.complete = ["end_turn", "stop_sequence"].includes(finishReason);
        if (finishReason === "max_tokens") state.truncated = true;
        onProgress({ ...state });
        return state;
      }
      if (state.content.length > 4_194_304)
        throw Error("Stream response exceeds the display limit");
      onProgress({ ...state });
      continue;
    }
    if (typeof data.model === "string") state.actualModel = data.model;
    const usage = object(data.usage);
    state.inputTokens = count(usage.prompt_tokens) ?? state.inputTokens;
    state.outputTokens = count(usage.completion_tokens) ?? state.outputTokens;
    const choices = Array.isArray(data.choices) ? data.choices : [];
    const choice = object(
      choices.find((value) => object(value).index === 0) ?? choices[0],
    );
    const delta = object(choice.delta);
    if (typeof delta.content === "string") state.content += delta.content;
    if (typeof choice.finish_reason === "string")
      finishReason = choice.finish_reason;
    if (state.content.length > 4_194_304)
      throw Error("Stream response exceeds the display limit");
    onProgress({ ...state });
  }
  if (protocol === "Gemini" && finishReason) {
    state.complete = finishReason === "STOP" && !geminiFailed;
    if (finishReason === "MAX_TOKENS" && !geminiBlocked) state.truncated = true;
    onProgress({ ...state });
    return state;
  }
  throw Error("Stream ended before its terminal event");
}
