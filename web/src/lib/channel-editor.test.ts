import { describe, expect, it } from "vitest";
import {
  channelNativeProtocol,
  newChannelDraft,
  savedChannelDraft,
  selectedChannelModels,
} from "./channel-editor";
import type { AdminChannel } from "./api/admin";

describe("channel editor drafts", () => {
  it("preserves operational settings and never puts masked credentials into a save draft", () => {
    const saved = {
      name: "source",
      type: 3,
      key: "masked-secret",
      models: "deployment",
      group: "private",
      base_url: "https://azure.invalid",
      api_version: "2025-04-01-preview",
      key_mode: "round_robin",
      status: 2,
      priority: 9,
      weight: 4,
      external_channel_id: "9007199254740993123",
      endpoint_code: "glm-prod",
      traffic_policy: {
        max_concurrency: 2,
        first_byte_timeout_ms: 1000,
        total_timeout_ms: 5000,
        slow_response_threshold_ms: 300,
        slow_response_consecutive: 3,
        cooldown_seconds: 20,
      },
      task_plugin_id: 42,
    } as AdminChannel;
    expect(savedChannelDraft(saved)).toMatchObject({ ...saved, key: "" });
  });
  it("prunes metadata of removed models without discarding retained discovery evidence", () => {
    const draft = {
      ...newChannelDraft(),
      models: "a,b",
      model_capabilities: { a: "LLM", b: "VideoGeneration" },
      model_observations: { a: { context_window: 1024 }, b: { name: "B" } },
    };
    expect(selectedChannelModels(draft, " b,c ")).toMatchObject({
      models: " b,c ",
      model_capabilities: { b: "VideoGeneration" },
      model_observations: { b: { name: "B" } },
    });
    expect(
      selectedChannelModels(
        draft,
        "c",
        { c: "ImageGeneration" },
        { c: { name: "C" } },
      ),
    ).toMatchObject({
      model_capabilities: { c: "ImageGeneration" },
      model_observations: { c: { name: "C" } },
    });
  });
  it("keeps new billing policies opt-in and retains saved policy and protocol choices", () => {
    expect(newChannelDraft().billing_policy).toEqual({
      empty_response: false,
      content_filtered: false,
      interrupted: false,
    });
    const channel = {
      name: "configured",
      type: 1,
      models: "m",
      group: "default",
      base_url: "",
      key_mode: "",
      status: 1,
      priority: 0,
      weight: 1,
      category: "cloud",
      vendor: "Acme",
      supported_protocols: ["Gemini"],
      billing_policy: {
        empty_response: true,
        content_filtered: false,
        interrupted: true,
      },
    } as AdminChannel;
    expect(savedChannelDraft(channel)).toMatchObject({
      category: "cloud",
      vendor: "Acme",
      supported_protocols: ["Gemini"],
      billing_policy: channel.billing_policy,
      key: "",
    });
  });
  it.each([
    [1, "OpenAI"],
    [3, "OpenAI"],
    [14, "Anthropic"],
    [25, "Gemini"],
    [15, "Bedrock"],
    [61, "VideoTasks"],
  ])(
    "describes adapter %s without claiming other wire protocols",
    (type, protocol) => {
      expect(channelNativeProtocol(Number(type))).toBe(protocol);
    },
  );
});
