package controller

import (
	"starhub/model"
	"starhub/relay/channel"
	"strings"
	"testing"
)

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
