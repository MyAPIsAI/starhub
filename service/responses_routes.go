package service

import (
	"net/http"
	"slices"
	"strings"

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
		return meta.ModelType == "text" && HasResponsesEndpoint(ch, name)
	}
	return (meta == nil || !HasNonChatTags(meta.TagList())) &&
		!strings.HasPrefix(name, "text-embedding-") && HasResponsesEndpoint(ch, name)
}

func HasConfirmedResponsesEndpoint(ch *model.Channel, name string) bool {
	if ch.ProtocolProbes["Responses|"+name].OK {
		return true
	}
	switch strings.TrimRight(ch.BaseURL, "/") {
	case "", "https://api.openai.com", "https://api.openai.com/v1":
		return ch.Type == channel.ChannelTypeOpenAI
	default:
		return false
	}
}

func HasResponsesEndpoint(ch *model.Channel, name string) bool {
	adaptor, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
	if err != nil {
		return false
	}
	if _, err := adaptor.ModeURL(ch.BaseURL, channel.RelayModeResponses); err != nil {
		return false
	}
	// Legacy native channels default to the adaptor's endpoint. A definitive
	// protocol probe can rule it out for one model without disabling chat.
	probe := ch.ProtocolProbes["Responses|"+name]
	if probe.OK {
		return true
	}
	switch probe.HTTPStatus {
	case http.StatusNotFound, http.StatusMethodNotAllowed, http.StatusNotImplemented:
		return false
	}
	return probe.Code != "probe_protocol_unsupported" &&
		(probe.HTTPStatus < http.StatusOK || probe.HTTPStatus >= http.StatusMultipleChoices)
}
