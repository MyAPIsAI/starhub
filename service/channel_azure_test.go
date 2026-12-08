package service

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/internal/upstream"
	"starhub/model"
	"starhub/relay/channel"
)

func TestAzureNativeAndExplicitProtocolProbes(t *testing.T) {
	previous := upstream.PolicyJSON()
	t.Cleanup(func() { _ = upstream.ApplyPolicy(previous) })
	if err := upstream.ApplyPolicy(`{"enabled":false}`); err != nil {
		t.Fatal(err)
	}
	for _, status := range []int{200, 401, 403, 404, 429} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			hits := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits++
				if r.URL.Path != "/openai/deployments/prod-chat/chat/completions" || r.URL.Query().Get("api-version") != "2024-10-21" || r.Header.Get("api-key") != "azure-fixture-key" || r.Header.Get("Authorization") != "" {
					t.Error("probe lost Azure transport")
				}
				w.WriteHeader(status)
				if status == 200 {
					fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}`)
				} else {
					fmt.Fprint(w, `{"error":{"code":"fixture","message":"fixture error"}}`)
				}
			}))
			defer server.Close()
			ch := &model.Channel{Type: channel.ChannelTypeAzure, Key: "azure-fixture-key", BaseURL: server.URL, APIVersion: "2024-10-21"}
			for _, protocol := range []string{"", "OpenAI"} {
				result := ProbeChannelProtocol(t.Context(), ch, "prod-chat", protocol)
				if result.OK != (status == 200) || result.HTTPStatus != status {
					t.Fatalf("unexpected probe: %+v", result)
				}
			}
			for _, protocol := range []string{"Responses", "Anthropic", "Gemini"} {
				if result := ProbeChannelProtocol(t.Context(), ch, "prod-chat", protocol); result.OK || result.Code != "probe_protocol_unsupported" {
					t.Fatalf("unsupported protocol accepted: %+v", result)
				}
			}
			if hits != 2 {
				t.Fatalf("unsupported probes contacted upstream: %d", hits)
			}
		})
	}
}

func TestAzureProbeRejectsRedirect(t *testing.T) {
	previous := upstream.PolicyJSON()
	t.Cleanup(func() { _ = upstream.ApplyPolicy(previous) })
	if err := upstream.ApplyPolicy(`{"enabled":false}`); err != nil {
		t.Fatal(err)
	}
	hits := 0
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits++; w.WriteHeader(500) }))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusTemporaryRedirect)
	}))
	defer source.Close()
	ch := &model.Channel{Type: channel.ChannelTypeAzure, BaseURL: source.URL, Key: "azure-fixture-key", APIVersion: "2024-10-21"}
	result := ProbeChannelProtocol(t.Context(), ch, "prod-chat", "OpenAI")
	if result.OK || result.HTTPStatus != 307 || hits != 0 {
		t.Fatalf("probe followed redirect: %+v hits=%d", result, hits)
	}
}
