import { describe, expect, it } from "vitest";
import {
  defaultChannelProbeProtocol,
  defaultVideoGenerationProtocol,
  isChannelImageModel,
  isChannelVideoModel,
} from "../src/features/channel-media-models";

describe("compatible channel media tests", () => {
  const channel = {
    type: 1,
    model_capabilities: {
      "custom-image": "ImageGeneration",
      "custom-video": "VideoGeneration",
      "glm-5.3": "LLM",
    },
  };

  it("recognizes Seedance short names and custom video metadata without sending chat probes", () => {
    for (const name of ["doubao-seedance-2.0", "sora-2", "custom-video"]) {
      expect(isChannelVideoModel(channel, name)).toBe(true);
      expect(isChannelImageModel(channel, name)).toBe(false);
      expect(defaultChannelProbeProtocol(channel, name)).toBe("VideoTasks");
    }
    expect(defaultVideoGenerationProtocol(channel, "doubao-seedance-2.0")).toBe(
      "VideoTasks",
    );
    expect(defaultVideoGenerationProtocol(channel, "sora-2")).toBe(
      "OpenAIVideos",
    );
    expect(
      defaultVideoGenerationProtocol({ type: 32 }, "doubao-seedance-2.0"),
    ).toBe("ArkVideoTasks");
  });

  it("offers image generation for image models and keeps chat models out of the paid picker", () => {
    for (const name of ["gpt-image-1", "doubao-seedream-4-0", "custom-image"]) {
      expect(isChannelImageModel(channel, name)).toBe(true);
      expect(defaultChannelProbeProtocol(channel, name)).toBe("ImageModels");
    }
    for (const name of ["glm-5.3", "gpt-4.1", "unknown-chat"]) {
      expect(isChannelImageModel(channel, name)).toBe(false);
      expect(defaultChannelProbeProtocol(channel, name)).toBe("OpenAI");
    }
  });
  it("keeps explicit capability metadata authoritative", () => {
    const configured = {
      type: 1,
      model_capabilities: { "sora-2": "LLM", "gpt-image-2": "Embedding" },
    };
    expect(isChannelVideoModel(configured, "sora-2")).toBe(false);
    expect(isChannelImageModel(configured, "gpt-image-2")).toBe(false);
  });
});
