import { validateDemoRequest, type DemoRequest } from "./request-contract";
import { writeStoredContent } from "./region-runtime";
import {
  conversationLimit,
  type ConversationTurn,
} from "./playground-conversation";

type ReplayRecord = {
  trace_id: string;
  owner_id?: number;
  key_id?: string;
  model?: string;
  requested_model?: string;
  protocol?: string;
  request?: unknown;
};

export function requestReplayStorageKey(
  owner: number | null,
  intent: string | null,
) {
  return owner &&
    Number.isSafeInteger(owner) &&
    owner > 0 &&
    intent &&
    /^[A-Za-z0-9-]{8,80}$/.test(intent)
    ? `veyra-request-replay-v1:${owner}:${intent}`
    : null;
}

export function reusableRequestDraft(
  record: ReplayRecord | null,
  owner: number | null,
  contentAllowed: boolean,
) {
  if (
    !contentAllowed ||
    !record ||
    !owner ||
    !Number.isSafeInteger(owner) ||
    owner <= 0 ||
    (record.owner_id !== undefined && record.owner_id !== owner)
  )
    return;
  const request = record.request as DemoRequest | undefined;
  try {
    if (
      !request ||
      !Array.isArray(request.messages) ||
      request.messages.some(
        (message) => !message || typeof message !== "object",
      ) ||
      !validateDemoRequest(request)
    )
      return;
    const system =
      request.messages[0]?.role === "system" ? request.messages[0].content : "";
    const messages =
      request.messages[0]?.role === "system"
        ? request.messages.slice(1)
        : request.messages;
    if (
      messages.length % 2 !== 1 ||
      messages.at(-1)?.role !== "user" ||
      messages.length > conversationLimit * 2 + 1 ||
      request.messages.reduce(
        (sum, message) => sum + message.content.length,
        0,
      ) > 131072
    )
      return;
    const history: ConversationTurn[] = [];
    for (let i = 0; i < messages.length - 1; i += 2) {
      if (messages[i].role !== "user" || messages[i + 1].role !== "assistant")
        return;
      history.push({
        user: messages[i].content,
        assistant: messages[i + 1].content,
      });
    }
    const prompt = messages.at(-1)!.content;
    if (!prompt.trim()) return;
    return {
      model: request.model,
      protocol: request.protocol,
      prompt,
      system,
      temperature: request.temperature,
      maxTokens: request.max_tokens,
      capability: request.capability,
      chainId: request.chainId,
      history,
      includeHistory: history.length > 0,
    };
  } catch {
    return;
  }
}

// Every navigation gets its own account-bound draft. Configuration-only links
// never consume or replace the account's ordinary editor draft or conversation.
export function prepareRequestReplay(
  record: ReplayRecord,
  owner: number | null,
  contentAllowed: boolean,
  ownedKeyIDs: string[],
) {
  const intent =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  const draftKey = requestReplayStorageKey(owner, intent);
  const draft = reusableRequestDraft(record, owner, contentAllowed);
  const keyId = ownedKeyIDs.includes(record.key_id ?? "")
    ? (record.key_id ?? "")
    : "";
  if (draft && draftKey)
    sessionStorage.setItem(draftKey, writeStoredContent({ ...draft, keyId }));
  const params = new URLSearchParams({
    replay: intent,
    key: keyId,
    model: draft?.model ?? record.requested_model ?? record.model ?? "",
    protocol: draft?.protocol ?? record.protocol ?? "OpenAI",
  });
  return `/console/playground?${params}`;
}
