package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"strings"
	"testing"
)

func TestGeminiConvertedToolOnlyFallbackSettlement(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(fmt.Sprintf("stream=%t", stream), func(t *testing.T) {
			newTestDB(t)
			args := `{"data":"` + strings.Repeat("x", 4096) + `"}`
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if stream {
					w.Header().Set("Content-Type", "text/event-stream")
					call := map[string]any{"index": 0, "id": "call_1", "type": "function", "function": map[string]any{"name": "lookup", "arguments": args}}
					payload, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]any{"tool_calls": []any{call}}}}})
					fmt.Fprintf(w, "data: %s\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n", payload)
				} else {
					w.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "tool_calls": []any{map[string]any{"id": "call_1", "type": "function", "function": map[string]any{"name": "lookup", "arguments": args}}}}, "finish_reason": "tool_calls"}}})
				}
			}))
			defer up.Close()
			responsesTestChannel(t, up.URL, channel.ChannelTypeOpenAI)
			u := newUser(t, "tool-fallback", common.RoleUser, 10000000)
			token := mustToken(t, u.ID, 10000000)
			path := "/v1beta/models/gpt-4o:generateContent"
			if stream {
				path = "/v1beta/models/gpt-4o:streamGenerateContent?alt=sse"
			}
			w := httptest.NewRecorder()
			geminiTestHandler().ServeHTTP(w, geminiTestRequest(token.PlaintextKey(), path, `{"contents":[{"parts":[{"text":"x"}]}],"tools":[{"functionDeclarations":[{"name":"lookup"}]}]}`))
			if w.Code != 200 || !strings.Contains(w.Body.String(), "functionCall") {
				t.Fatalf("tool response lost: %d %s", w.Code, w.Body.String())
			}
			logs, n, err := model.ListLogs(u.ID, 1, 10, "")
			if err != nil || n != 1 || logs[0].Status != 1 || logs[0].CompletionTokens != dto.EstimateTokens("lookup"+args) {
				t.Fatalf("tool output unbilled: %+v %v", logs, err)
			}
		})
	}
}
