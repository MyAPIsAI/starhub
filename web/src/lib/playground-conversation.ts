import type { DemoRequest } from "./request-contract";

export type ConversationTurn = { user: string; assistant: string };
export const conversationLimit = 10;
const characterLimit = 512_000;

export function conversationStorageKey(
  owner: number | null,
  key: string,
  model: string,
  protocol: string,
  replayIntent?: string,
) {
  return owner && key
    ? `myapis-conversation-v1:${JSON.stringify([owner, key, model, protocol, ...(replayIntent ? ["replay", replayIntent] : [])])}`
    : null;
}

export function readConversation(value: string | null): ConversationTurn[] {
  try {
    const rows: unknown = JSON.parse(value ?? "[]");
    if (!Array.isArray(rows)) return [];
    const valid = rows.filter(
      (row): row is ConversationTurn =>
        row &&
        typeof row.user === "string" &&
        typeof row.assistant === "string",
    );
    return boundedConversation(valid);
  } catch {
    return [];
  }
}

export function boundedConversation(
  turns: ConversationTurn[],
): ConversationTurn[] {
  const result = turns.slice(-conversationLimit);
  while (
    result.reduce(
      (sum, turn) => sum + turn.user.length + turn.assistant.length,
      0,
    ) > characterLimit
  )
    result.shift();
  return result;
}

export function conversationMessages(
  turns: ConversationTurn[],
): DemoRequest["messages"] {
  return turns.flatMap((turn) => [
    { role: "user" as const, content: turn.user },
    { role: "assistant" as const, content: turn.assistant },
  ]);
}
