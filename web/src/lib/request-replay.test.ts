import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultDemoRequest } from "./request-contract";
import {
  prepareRequestReplay,
  requestReplayStorageKey,
  reusableRequestDraft,
} from "./request-replay";
import { readStoredContent } from "./region-runtime";

afterEach(() => vi.unstubAllGlobals());

describe("request replay intent isolation", () => {
  it("opens API metadata without reading, writing or deleting an ordinary draft", () => {
    const setItem = vi.fn();
    const getItem = vi.fn();
    vi.stubGlobal("sessionStorage", { setItem, getItem });
    const path = prepareRequestReplay(
      {
        trace_id: "log_1",
        owner_id: 7,
        key_id: "foreign-key",
        model: "glm-5.2",
        protocol: "Gemini",
      },
      7,
      true,
      ["own-key"],
    );
    const params = new URL(path, "http://localhost").searchParams;
    expect(params.get("model")).toBe("glm-5.2");
    expect(params.get("protocol")).toBe("Gemini");
    expect(params.get("key")).toBe("");
    expect(requestReplayStorageKey(7, params.get("replay"))).toBeTruthy();
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
  });
  it("keeps owned input and conversation only in an explicit account-bound intent", () => {
    const setItem = vi.fn();
    vi.stubGlobal("sessionStorage", { setItem });
    const request = defaultDemoRequest("glm-5.2");
    request.messages = [
      { role: "system", content: "Fixture system" },
      { role: "user", content: "First question" },
      { role: "assistant", content: "First response" },
      { role: "user", content: "Follow-up question" },
    ];
    const record = {
      trace_id: "local-request",
      owner_id: 7,
      key_id: "own-key",
      request,
    };
    const path = prepareRequestReplay(record, 7, true, ["own-key"]);
    const intent = new URL(path, "http://localhost").searchParams.get("replay");
    expect(setItem.mock.calls[0][0]).toBe(requestReplayStorageKey(7, intent));
    expect(readStoredContent(setItem.mock.calls[0][1], 60)).toMatchObject({
      prompt: "Follow-up question",
      system: "Fixture system",
      keyId: "own-key",
      history: [{ user: "First question", assistant: "First response" }],
    });
    expect(reusableRequestDraft(record, 8, true)).toBeUndefined();
    expect(reusableRequestDraft(record, 7, false)).toBeUndefined();
  });
  it("does not promise restoration of malformed or unsupported request input", () => {
    expect(
      reusableRequestDraft(
        { trace_id: "bad", request: { messages: [null] } },
        7,
        true,
      ),
    ).toBeUndefined();
    const request = defaultDemoRequest();
    request.messages = [
      { role: "assistant", content: "No editable user input" },
    ];
    expect(
      reusableRequestDraft({ trace_id: "unsupported", request }, 7, true),
    ).toBeUndefined();
    expect(requestReplayStorageKey(null, "valid-intent")).toBeNull();
    expect(requestReplayStorageKey(7, "../foreign")).toBeNull();
  });
});
