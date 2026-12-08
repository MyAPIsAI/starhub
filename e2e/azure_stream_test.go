package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/model"
)

func TestAzureStreamingRouterUsageAndUnsupportedEndpoints(t *testing.T) {
	env := setupRelayApp(t)
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/openai/deployments/gpt-4o/chat/completions" || r.URL.Query().Get("api-version") != "2024-10-21" || r.Header.Get("api-key") != upstreamKey || r.Header.Get("Authorization") != "" {
			t.Error("incorrect Azure stream transport")
		}
		var body struct {
			Stream        bool `json:"stream"`
			StreamOptions struct {
				IncludeUsage bool `json:"include_usage"`
			} `json:"stream_options"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || !body.Stream || !body.StreamOptions.IncludeUsage {
			t.Error("stream usage request missing")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, chunk := range []string{
			`{"choices":[],"prompt_annotations":[{"prompt_index":0,"content_filter_results":{}}]}`,
			`{"id":"azure-stream","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}`,
			`{"id":"azure-stream","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`,
			`{"id":"azure-stream","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":50,"total_tokens":150}}`,
			`[DONE]`,
		} {
			fmt.Fprintf(w, "data: %s\n\n", chunk)
		}
	}))
	defer server.Close()
	id := createChannelID(t, env, map[string]any{"name": "Azure stream", "type": 3, "base_url": server.URL, "key": upstreamKey, "models": "gpt-4o", "api_version": "2024-10-21"})
	response := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, map[string]any{"model": "gpt-4o", "messages": []map[string]string{{"role": "user", "content": "hello"}}, "stream": true, "max_tokens": 100})
	if response.Status != 200 || !strings.Contains(response.Body, "[DONE]") || !strings.Contains(response.Body, `"content":"ok"`) {
		t.Fatalf("stream failed: %d %s", response.Status, response.Body)
	}
	logs, _, err := model.ListLogs(env.rootID, 1, 10, "gpt-4o")
	if err != nil || len(logs) != 1 || logs[0].PromptTokens != 100 || logs[0].CompletionTokens != 50 || !logs[0].ResponseCompleted {
		t.Fatalf("stream usage not settled correctly: %+v %v", logs, err)
	}
	response = doRequest(env.base, "POST", "/api/channel/fetch_models", env.session, map[string]any{"channel_id": id})
	if response.Status != 400 {
		t.Fatalf("Azure model discovery was enabled: %d", response.Status)
	}
	response = doRequest(env.base, "POST", "/v1/embeddings", env.apiKey, map[string]any{"model": "gpt-4o", "input": "hello"})
	if response.Status == 200 || hits.Load() != 1 {
		t.Fatal("unsupported endpoint contacted Azure chat upstream")
	}
}

func TestAzureRedirectDoesNotForwardCredential(t *testing.T) {
	env := setupRelayApp(t)
	var leaked atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { leaked.Add(1); w.WriteHeader(500) }))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusTemporaryRedirect)
	}))
	defer source.Close()
	createChannelID(t, env, map[string]any{"name": "Azure redirect", "type": 3, "base_url": source.URL, "key": upstreamKey, "models": "gpt-4o"})
	response := doRequest(env.base, "POST", "/v1/chat/completions", env.apiKey, map[string]any{"model": "gpt-4o", "messages": []map[string]string{{"role": "user", "content": "hello"}}})
	if response.Status == 200 || leaked.Load() != 0 {
		t.Fatalf("redirect followed: status=%d hits=%d", response.Status, leaked.Load())
	}
}
