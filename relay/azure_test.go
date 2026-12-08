package relay

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"starhub/relay/channel"
)

func TestAzureConnectionIsolationAndCapabilities(t *testing.T) {
	var wg sync.WaitGroup
	for _, version := range []string{"2024-10-21", "2025-04-01-preview"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			a, err := GetChatAdaptor(channel.ChannelTypeAzure, channel.ConnectionOptions{APIVersion: version})
			if err != nil {
				t.Error(err)
				return
			}
			for range 100 {
				if got := a.ChatURL("https://example.invalid/openai/", "key", "prod-chat", true); got != "https://example.invalid/openai/deployments/prod-chat/chat/completions?api-version="+version {
					t.Errorf("wrong URL: %s", got)
				}
			}
			req := httptest.NewRequest("POST", "https://example.invalid", nil)
			req.Header.Set("Authorization", "Bearer client-secret")
			if err := a.PrepareRequest(req, "azure-key", nil); err != nil || req.Header.Get("api-key") != "azure-key" || req.Header.Get("Authorization") != "" {
				t.Error("incorrect Azure authentication")
			}
			for mode := channel.RelayModeChat; mode <= channel.RelayModeResponses; mode++ {
				if _, err := ModeEndpoint(a, "https://example.invalid", "prod-chat", mode); !errors.Is(err, channel.ErrUnsupportedMode) {
					t.Errorf("mode %d accidentally enabled", mode)
				}
			}
			if _, err := a.RealtimeURL("https://example.invalid", "prod-chat"); !errors.Is(err, channel.ErrUnsupportedMode) {
				t.Error("realtime enabled")
			}
		}()
	}
	wg.Wait()
	if _, err := GetTaskAdaptor(channel.ChannelTypeAzure); err == nil {
		t.Fatal("task endpoint enabled")
	}
}

func TestAzureResponseUsageAndStreamFailures(t *testing.T) {
	a, err := GetChatAdaptor(channel.ChannelTypeAzure)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, body     string
		stream, failed bool
	}{
		{"json", `{"id":"chat-1","object":"chat.completion","model":"prod-chat","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}`, false, false},
		{"sse", "data: {\"id\":\"chat-1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ok\"},\"finish_reason\":null}]}\n\ndata: {\"id\":\"chat-1\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: {\"id\":\"chat-1\",\"choices\":[],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":1,\"total_tokens\":3}}\n\ndata: [DONE]\n\n", true, false},
		{"interrupted", "data: {\"id\":\"chat-1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"ok\"}}]}\n\n", true, true},
		{"stream-error", "data: {\"error\":{\"message\":\"blocked\",\"type\":\"content_filter\"}}\n\n", true, true},
		{"json-error", `{"error":{"message":"blocked","type":"content_filter"}}`, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res := &http.Response{StatusCode: 200, Header: http.Header{}, Body: http.NoBody}
			res.Body = newReadCloser(tc.body)
			usage, _, err := a.HandlePassthroughResponse(httptest.NewRecorder(), res, tc.stream)
			if (err != nil) != tc.failed {
				t.Fatalf("error=%v", err)
			}
			if !tc.failed && (usage == nil || usage.TotalTokens() != 3) {
				t.Fatalf("usage=%+v", usage)
			}
		})
	}
}

type azureReadCloser struct{ *strings.Reader }

func (azureReadCloser) Close() error         { return nil }
func newReadCloser(s string) azureReadCloser { return azureReadCloser{strings.NewReader(s)} }

func ExampleSupportedChannelTypes_azure() { fmt.Println(SupportedChannelTypes()[3]) /* Output: azure */ }
