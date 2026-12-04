package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

type geminiTestTransport func(*http.Request) (*http.Response, error)

func (f geminiTestTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGeminiDeliveryAndSettlement(t *testing.T) {
	const upstreamError = `{"error":{"code":500,"message":"provider-private"}}`
	const unspecified = `{"candidates":[{"finishReason":"FINISH_REASON_UNSPECIFIED"}]}`
	const completed = `{"candidates":[{"content":{"parts":[{"text":"abcd"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1}}`
	const invalidTool = `{"choices":[{"message":{"role":"assistant","tool_calls":[{"type":"function","function":{"name":"lookup","arguments":"{"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":1,"completion_tokens":2}}`
	const choices = `{"choices":[{"index":0,"message":{"content":"abcd"}},{"index":1,"message":{"content":"abcdefghijkl"}}]}`
	const streamChoices = `{"choices":[{"index":0,"delta":{"content":"ab"}},{"index":1,"delta":{"content":"abcdefghijkl"}}]}`
	const tail = `{"choices":[{"index":0,"delta":{"content":"cd"},"finish_reason":"stop"}]}`
	sse := func(chunks ...string) string { return "data: " + strings.Join(chunks, "\n\ndata: ") + "\n\n" }
	for _, tc := range []struct {
		name          string
		inbound       dto.InboundFormat
		provider      int
		stream        bool
		count         int
		response      string
		code, status  int
		input, output int64
		marker        string
	}{
		{"provider error", dto.InboundOpenAI, channel.ChannelTypeGemini, false, 1, upstreamError, 502, 2, 0, 0, `"error"`},
		{"unspecified only", dto.InboundOpenAI, channel.ChannelTypeGemini, true, 1, sse(unspecified), 502, 2, 0, 0, `"error"`},
		{"late error", dto.InboundOpenAI, channel.ChannelTypeGemini, true, 1, sse(completed, upstreamError), 200, 2, 1, 1, "upstream_response_incomplete"},
		{"duplicate index", dto.InboundGemini, channel.ChannelTypeGemini, false, 2, `{"candidates":[{"index":0,"finishReason":"STOP"},{"index":0,"finishReason":"STOP"}]}`, 502, 2, 0, 0, `"error"`},
		{"malformed native stream", dto.InboundGemini, channel.ChannelTypeGemini, true, 1, ": heartbeat\n\n" + sse("broken-data", completed), 502, 2, 0, 0, `"error"`},
		{"native late error before delivery", dto.InboundGemini, channel.ChannelTypeGemini, true, 1, sse(completed, upstreamError), 502, 2, 0, 0, `"error"`},
		{"invalid tool", dto.InboundGemini, channel.ChannelTypeOpenAI, false, 1, invalidTool, 502, 2, 0, 0, `"error"`},
		{"invalid tool JSON as SSE", dto.InboundClaude, channel.ChannelTypeOpenAI, true, 1, invalidTool, 502, 2, 0, 0, `"error"`},
		{"invalid streamed tool", dto.InboundClaude, channel.ChannelTypeOpenAI, true, 1, sse(`{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"lookup","arguments":"{"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":2,"completion_tokens":3}}`, "[DONE]"), 502, 2, 0, 0, `"error"`},
		{"native withheld tail", dto.InboundGemini, channel.ChannelTypeGemini, true, 1, sse(`{"candidates":[{"content":{"parts":[{"text":"abcd"}]}}]}`, `{"candidates":[{"content":{"parts":[{"text":"hidden long tail"}]},"finishReason":"STOP"}]}`, upstreamError), 200, 2, 1, 1, "UNAVAILABLE"},
		{"unusable tool after text", dto.InboundClaude, channel.ChannelTypeOpenAI, true, 1, sse(`{"choices":[{"delta":{"content":"abcd"}}]}`, `{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"lookup","arguments":"{"}}]},"finish_reason":"tool_calls"}]}`, "[DONE]"), 200, 2, 1, 1, "event: error"},
		{"native choices", dto.InboundOpenAI, channel.ChannelTypeOpenAI, false, 2, choices, 200, 1, 1, 4, "abcdefghijkl"},
		{"stream choices", dto.InboundOpenAI, channel.ChannelTypeOpenAI, true, 2, sse(streamChoices, tail, "[DONE]"), 200, 1, 1, 4, "[DONE]"},
		{"stream measured", dto.InboundOpenAI, channel.ChannelTypeOpenAI, true, 2, sse(streamChoices, tail, `{"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":11}}`, "[DONE]"), 200, 1, 7, 11, "[DONE]"},
		{"filtered", dto.InboundOpenAI, channel.ChannelTypeGemini, false, 1, `{"promptFeedback":{"blockReason":"SAFETY"}}`, 200, 2, 0, 0, "content_filter"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			sends := 0
			old := upstreamHTTPClient
			t.Cleanup(func() { upstreamHTTPClient = old })
			upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
				sends++
				ct := "application/json"
				if strings.HasPrefix(tc.response, "data:") || strings.HasPrefix(tc.response, ":") {
					ct = "text/event-stream"
				}
				return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {ct}}, Body: io.NopCloser(strings.NewReader(tc.response)), Request: r}, nil
			})}
			for range 2 {
				responsesTestChannel(t, "https://provider.invalid", tc.provider)
			}
			u := newUser(t, "delivery", common.RoleUser, 10000000)
			token := mustToken(t, u.ID, 1000000)
			rec := httptest.NewRecorder()
			var r *http.Request
			var h http.Handler
			if tc.inbound == dto.InboundGemini {
				method := "generateContent"
				if tc.stream {
					method = "streamGenerateContent?alt=sse"
				}
				r = geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:"+method, fmt.Sprintf(`{"contents":[{"parts":[{"text":"abcd"}]}],"generationConfig":{"candidateCount":%d}}`, tc.count))
				h = geminiTestHandler()
			} else {
				path := "/v1/chat/completions"
				handler := http.HandlerFunc(RelayChat)
				if tc.inbound == dto.InboundClaude {
					path = "/v1/messages"
					handler = RelayClaudeChat
				}
				r = httptest.NewRequest("POST", path, strings.NewReader(fmt.Sprintf(`{"model":"gpt-4o","max_tokens":20,"stream":%t,"n":%d,"messages":[{"role":"user","content":"abcd"}]}`, tc.stream, tc.count)))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				h = middleware.TokenAuth(middleware.Distribute(tc.inbound)(handler))
			}
			middleware.RequestLog(h).ServeHTTP(rec, r)
			wire := rec.Body.String()
			if sends != 1 || rec.Code != tc.code || !strings.Contains(wire, tc.marker) || strings.Contains(wire, "provider-private") || strings.Contains(wire, "broken-data") || tc.status == 2 && strings.Contains(wire, "[DONE]") {
				t.Fatalf("wire=%d %s sends=%d", rec.Code, wire, sends)
			}
			logs, n, err := model.ListLogs(u.ID, 1, 10, "")
			if err != nil || n != 1 || logs[0].Status != tc.status || logs[0].PromptTokens != tc.input || logs[0].CompletionTokens != tc.output {
				t.Fatalf("unexpected settlement: %+v %v", logs, err)
			}
			var charges int64
			if err := model.DB.Model(&model.MoneyEntry{}).Where("user_id=? AND kind='consumption'", u.ID).Count(&charges).Error; err != nil {
				t.Fatal(err)
			}
			after, err := model.GetUserByID(u.ID)
			if err != nil {
				t.Fatal(err)
			}
			before := common.QuotaMoney(u.Quota, u.QuotaRemainderNano)
			balance := common.QuotaMoney(after.Quota, after.QuotaRemainderNano)
			fee := common.QuotaMoney(logs[0].Quota, logs[0].QuotaRemainderNano)
			wantCharges := int64(0)
			if tc.input+tc.output > 0 {
				wantCharges = 1
			}
			if charges != wantCharges || fee.Sign() != int(wantCharges) || before.Sub(before, balance).Cmp(fee) != 0 {
				t.Fatalf("charges=%d balance=%s fee=%s", charges, balance, fee)
			}
		})
	}
}
