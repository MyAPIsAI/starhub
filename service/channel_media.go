package service

import (
	"strings"

	"starhub/model"
	"starhub/relay/channel/ark"
)

// Channel media hints are diagnostic metadata, never authorization or pricing.
func channelMediaKind(ch *model.Channel, public, upstream string) string {
	if hint := ch.ModelCapabilities[public]; hint != "" {
		return hint
	}
	if hint := ch.ModelCapabilities[upstream]; hint != "" {
		return hint
	}
	for _, name := range []string{public, upstream} {
		if ark.IsVideoModel(name) || name == "sora" || strings.HasPrefix(name, "sora-") {
			return "VideoGeneration"
		}
		for _, prefix := range []string{"doubao-seedream-", "seedream-", "dall-e-", "gpt-image-", "chatgpt-image-", "flux.", "flux-"} {
			if strings.HasPrefix(name, prefix) {
				return "ImageGeneration"
			}
		}
	}
	return ""
}

func IsChannelVideoModel(ch *model.Channel, name string) bool {
	return channelMediaKind(ch, name, ch.RuntimeModel) == "VideoGeneration"
}

// ChannelAllowsTextGeneration excludes known media-only and embedding models.
func ChannelAllowsTextGeneration(ch *model.Channel, name string) bool {
	switch channelMediaKind(ch, name, ch.RuntimeModel) {
	case "", "LLM", "VLM":
		return true
	default:
		return false
	}
}
