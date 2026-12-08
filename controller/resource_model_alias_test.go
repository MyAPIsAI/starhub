package controller

import (
	"encoding/json"
	"strings"
	"testing"

	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

func TestAzureResourceDeploymentAlias(t *testing.T) {
	ch := &model.Channel{Type: channel.ChannelTypeAzure, BaseURL: "https://example.invalid", APIVersion: "2024-10-21", RuntimeModel: "prod-chat"}
	call, err := resourceUpstreamCall(ch, "vendor/public-model", upstreamCall{body: []byte(`{"model":"vendor/public-model","messages":[]}`)})
	var body map[string]any
	if err != nil || json.Unmarshal(call.body, &body) != nil || body["model"] != "prod-chat" || call.url != "https://example.invalid/openai/deployments/prod-chat/chat/completions?api-version=2024-10-21" {
		t.Fatalf("incorrect Azure alias: %+v %v", call, err)
	}
}

func TestGoogleResourceModelAliases(t *testing.T) {
	for _, kind := range []int{channel.ChannelTypeGemini, channel.ChannelTypeVertex} {
		c := &model.Channel{Type: kind, RuntimeModel: "real"}
		call, err := resourceUpstreamCall(c, "public", upstreamCall{url: "https://host/models/public:generateContent", body: []byte(`{"contents":[]}`)})
		if err != nil || !strings.Contains(call.url, "/models/real:") || strings.Contains(string(call.body), `"model"`) {
			t.Fatalf("wrong native alias: %+v %v", call, err)
		}
		call, err = resourceUpstreamCall(c, "public", upstreamCall{url: "https://host/models/real:batchEmbedContents", body: []byte(`{"requests":[{"model":"models/public","content":{}}]}`)})
		if err != nil || !strings.Contains(string(call.body), `"model":"models/real"`) {
			t.Fatalf("wrong embedding alias: %+v %v", call, err)
		}
	}
}

func TestGoogleAliasUsesProviderThinkingBudget(t *testing.T) {
	ir := &dto.ChatRequest{Model: "public-chat", ReasoningEffort: "high", Messages: []dto.ChatMessage{{Role: "user", Text: "hi"}}}
	for _, kind := range []int{channel.ChannelTypeGemini, channel.ChannelTypeVertex} {
		ch := &model.Channel{Type: kind, RuntimeModel: "gemini-2.5-flash"}
		adaptor, err := relay.GetChatAdaptor(kind)
		if err != nil {
			t.Fatal(err)
		}
		body, err := convertChatRequest(adaptor, ch, ir, dto.InboundOpenAI, ir.Model)
		if err != nil || !strings.Contains(string(body), `"thinkingBudget":24576`) || ir.Model != "public-chat" {
			t.Fatalf("body=%s model=%s err=%v", body, ir.Model, err)
		}
	}
}
