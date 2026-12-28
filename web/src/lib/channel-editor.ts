import type { AdminChannel } from "./api/admin";
import type { ChannelInput } from "./api/channel";

export const newChannelDraft = (type = 1): ChannelInput => ({
  external_channel_id: "",
  endpoint_code: "",
  traffic_policy: {
    max_concurrency: 0,
    first_byte_timeout_ms: 0,
    total_timeout_ms: 0,
    slow_response_threshold_ms: 0,
    slow_response_consecutive: 0,
    cooldown_seconds: 0,
  },
  category: "",
  vendor: "",
  supported_protocols: [
    type === 14 ? "Anthropic" : type === 25 ? "Gemini" : "OpenAI",
  ],
  billing_policy: {
    empty_response: false,
    content_filtered: false,
    interrupted: false,
  },
  name: "",
  key: "",
  models: "",
  group: "default",
  base_url: "",
  api_version: type === 3 ? "2025-04-01-preview" : undefined,
  key_mode: "",
  type,
  status: 1,
  priority: 0,
  weight: 1,
});

export const savedChannelDraft = (channel: AdminChannel): ChannelInput => ({
  ...newChannelDraft(channel.type),
  category: channel.category ?? "",
  vendor: channel.vendor ?? "",
  external_channel_id: channel.external_channel_id ?? "",
  endpoint_code: channel.endpoint_code ?? "",
  traffic_policy: {
    ...newChannelDraft().traffic_policy!,
    ...channel.traffic_policy,
  },
  supported_protocols: channel.supported_protocols?.length
    ? channel.supported_protocols
    : [
        "OpenAI",
        "Anthropic",
        "Gemini",
        ...([1, 3].includes(channel.type) ? ["Responses"] : []),
      ],
  billing_policy: channel.billing_policy ?? {
    empty_response: false,
    content_filtered: false,
    interrupted: false,
  },
  name: channel.name,
  models: channel.models,
  model_capabilities: channel.model_capabilities ?? {},
  model_observations: channel.model_observations ?? {},
  group: channel.group,
  base_url: channel.base_url,
  api_version: channel.type === 3 ? channel.api_version : undefined,
  key_mode: channel.key_mode,
  type: channel.type,
  task_plugin_id: channel.task_plugin_id ?? 0,
  status: channel.status,
  priority: channel.priority,
  weight: channel.weight,
});

export function selectedChannelModels(
  draft: ChannelInput,
  models: string,
  capabilities = draft.model_capabilities ?? {},
  observations = draft.model_observations ?? {},
): ChannelInput {
  const ids = new Set(
    models
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  return {
    ...draft,
    models,
    model_capabilities: Object.fromEntries(
      Object.entries(capabilities).filter(([id]) => ids.has(id)),
    ),
    model_observations: Object.fromEntries(
      Object.entries(observations).filter(([id]) => ids.has(id)),
    ),
  };
}

// These describe the configured adapter, not unverified upstream capabilities.
export function channelNativeProtocol(type: number): string {
  if (type === 14) return "Anthropic";
  if (type === 25) return "Gemini";
  if (type === 15) return "Bedrock";
  if (type === 61) return "VideoTasks";
  return "OpenAI";
}
