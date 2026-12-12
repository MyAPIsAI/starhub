package service

import (
	"slices"
	"strings"

	"starhub/common"
	"starhub/internal/upstream"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/setting"
)

func HasNonChatTags(tags []string) bool {
	for _, tag := range []string{"image", "video", "embedding", "embeddings", "rerank", "audio", "tts", "stt"} {
		if slices.Contains(tags, tag) {
			return true
		}
	}
	return false
}

func ChannelAllowsResponses(ch *model.Channel, name string, meta *model.ModelMeta) bool {
	if setting.TaskPricingPolicy(name) != nil || !channelAllowsTextGeneration(ch, name) {
		return false
	}
	if meta != nil && meta.ModelType != "" {
		return meta.ModelType == "text" && HasResponsesEndpoint(ch)
	}
	return (meta == nil || !HasNonChatTags(meta.TagList())) &&
		!strings.HasPrefix(name, "text-embedding-") && HasResponsesEndpoint(ch)
}

func declaredResponsesEndpoint(ch *model.Channel) bool {
	switch strings.TrimRight(ch.BaseURL, "/") {
	case "", "https://api.openai.com", "https://api.openai.com/v1":
		return ch.Type == channel.ChannelTypeOpenAI
	default:
		return false
	}
}

// ResponsesCredentials intersects protocol evidence with enabled and admitted keys.
func ResponsesCredentials(ch *model.Channel, name string, confirmedOnly, published bool) map[string]bool {
	keys := ch.Keys()
	statuses := ch.KeyStatuses()
	declared := published || declaredResponsesEndpoint(ch)
	eligible := make(map[string]bool, len(keys))
	for index, key := range keys {
		if statuses[index] != common.StatusEnabled {
			continue
		}
		id := upstream.CredentialID(key)
		if ch.RuntimeKeys != nil && !ch.RuntimeKeys[id] {
			continue
		}
		state := ch.ResponsesProbeState(name, index)
		if state != model.ResponsesUnsupported && (!confirmedOnly || declared || state == model.ResponsesSupported) {
			eligible[id] = true
		}
	}
	return eligible
}

func HasResponsesEndpoint(ch *model.Channel) bool {
	adaptor, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
	if err != nil {
		return false
	}
	_, err = adaptor.ModeURL(ch.BaseURL, channel.RelayModeResponses)
	return err == nil
}
