import type { AdminChannel } from "../lib/api/admin";
import { isArkVideoModel } from "./ark-video-models";

type MediaChannel = Pick<AdminChannel, "type" | "model_capabilities">;

export function isVideoModelId(id: string): boolean {
  return isArkVideoModel(id) || /^sora(?:-|$)/.test(id);
}

export function isChannelVideoModel(
  channel: MediaChannel,
  id: string,
): boolean {
  return channel.model_capabilities?.[id]
    ? channel.model_capabilities[id] === "VideoGeneration"
    : isVideoModelId(id);
}

export function isChannelImageModel(
  channel: MediaChannel,
  id: string,
): boolean {
  if (isChannelVideoModel(channel, id)) return false;
  const capability = channel.model_capabilities?.[id];
  if (capability) return capability === "ImageGeneration";
  return (
    channel.type === 32 ||
    /^(doubao-seedream-|seedream-|dall-e-|gpt-image-|chatgpt-image-|flux[.-])/.test(
      id,
    )
  );
}

export function defaultChannelProbeProtocol(
  channel: MediaChannel,
  id: string,
): string {
  return isChannelVideoModel(channel, id) &&
    (channel.type === 1 || channel.type === 32)
    ? "VideoTasks"
    : isChannelImageModel(channel, id) &&
        (channel.type === 1 || channel.type === 32)
      ? "ImageModels"
      : channel.type === 1 || channel.type === 3
        ? "OpenAI"
        : "";
}

export function defaultVideoGenerationProtocol(
  channel: MediaChannel,
  id: string,
): string {
  return channel.type === 32
    ? "ArkVideoTasks"
    : /^sora(?:-|$)/.test(id)
      ? "OpenAIVideos"
      : "VideoTasks";
}
