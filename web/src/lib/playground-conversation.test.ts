import { describe, expect, it } from "vitest";
import {
  boundedConversation,
  conversationMessages,
  conversationStorageKey,
  readConversation,
} from "./playground-conversation";

describe("playground conversation boundaries", () => {
  it("isolates account, credential, model and protocol", () => {
    const keys = [
      [1, "1", "a", "OpenAI"],
      [2, "1", "a", "OpenAI"],
      [1, "2", "a", "OpenAI"],
      [1, "1", "b", "OpenAI"],
      [1, "1", "a", "Gemini"],
    ] as const;
    expect(
      new Set(
        keys.map(([owner, key, model, protocol]) =>
          conversationStorageKey(owner, key, model, protocol),
        ),
      ).size,
    ).toBe(5);
    expect(conversationStorageKey(null, "1", "a", "OpenAI")).toBeNull();
  });
  it("keeps complete pairs and rejects malformed storage", () => {
    const turn = { user: "question", assistant: "answer" };
    expect(conversationMessages([turn])).toEqual([
      { role: "user", content: "question" },
      { role: "assistant", content: "answer" },
    ]);
    expect(readConversation("{bad")).toEqual([]);
    expect(readConversation('[{"user":"missing answer"}]')).toEqual([]);
    expect(boundedConversation(Array(11).fill(turn))).toHaveLength(10);
    expect(
      boundedConversation([{ user: "x".repeat(512001), assistant: "answer" }]),
    ).toEqual([]);
  });
});
