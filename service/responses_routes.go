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
	if !ch.AllowsRequestProtocol("Responses") {
		return false
	}
	if setting.TaskPricingPolicy(name) != nil || !ChannelAllowsTextGeneration(ch, name) {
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

type ResponsesCredentialCoverage struct {
	Eligible    map[string]bool
	Unverified  bool
	Unsupported bool
}

// ResponsesCredentials intersects protocol evidence with enabled and admitted keys.
func ResponsesCredentials(ch *model.Channel, name string, confirmedOnly, published bool) ResponsesCredentialCoverage {
	keys := ch.Keys()
	statuses := ch.KeyStatuses()
	declared := published || declaredResponsesEndpoint(ch)
	coverage := ResponsesCredentialCoverage{Eligible: make(map[string]bool, len(keys))}
	for index, key := range keys {
		if statuses[index] != common.StatusEnabled {
			continue
		}
		id := upstream.CredentialID(key)
		if ch.RuntimeKeys != nil && !ch.RuntimeKeys[id] {
			continue
		}
		state := ch.ResponsesProbeState(name, index)
		switch {
		case state == model.ResponsesUnsupported:
			coverage.Unsupported = true
		case confirmedOnly && !declared && state != model.ResponsesSupported:
			coverage.Unverified = true
		default:
			coverage.Eligible[id] = true
		}
	}
	return coverage
}

func HasResponsesEndpoint(ch *model.Channel) bool {
	adaptor, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
	if err != nil {
		return false
	}
	_, err = adaptor.ModeURL(ch.BaseURL, channel.RelayModeResponses)
	return err == nil
}
