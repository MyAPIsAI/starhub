package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

func TestResponsesStreamPlaceholderUsageBilling(t *testing.T) {
	frame := func(payload string) string { return "data: " + payload + "\n\n" }
	delta := func(kind, text string) string {
		return frame(fmt.Sprintf(`{"type":%q,"delta":%q}`, kind, text))
	}
	const zeroUsage = `"usage":{"input_tokens":0,"output_tokens":0,"total_tokens":0}`
	progress := frame(`{"type":"response.in_progress","response":{"id":"r","status":"in_progress",` + zeroUsage + `}}`)
	prelude := frame(`{"type":"response.created","response":{"id":"r","status":"in_progress",`+zeroUsage+`}}`) + progress +
		frame(`{"type":"response.output_item.added","item":{"type":"reasoning"}}`) +
		frame(`{"type":"response.content_part.added","part":{"type":"reasoning_text"}}`)
	var reasoning strings.Builder
	for i := range 10 {
		count := 15
		if i == 9 {
			count = 17
		}
		reasoning.WriteString(delta("response.reasoning_text.delta", strings.Repeat("r", count)))
	}
	partial := prelude + reasoning.String()
	terminal := func(kind, status, usage string) string {
		if usage != "" {
			usage = "," + usage
		}
		return frame(fmt.Sprintf(`{"type":%q,"response":{"id":"r","status":%q%s}}`, kind, status, usage))
	}
	const measuredUsage = `"usage":{"input_tokens":10,"output_tokens":50,"input_tokens_details":{"cached_tokens":4},"output_tokens_details":{"reasoning_tokens":48}}`
	type testCase struct {
		name, wire, source      string
		cancelLast, readFailure bool
		prompt, output          int64
		cached, reasoning       int64
		status                  int
	}
	tests := []testCase{
		{name: "reasoning disconnect", wire: partial, cancelLast: true, prompt: 2, output: 38, status: 3, source: "estimated"},
		{name: "upstream EOF", wire: partial, prompt: 2, output: 38, status: 2, source: "estimated"},
		{name: "upstream read failure", wire: partial, readFailure: true, prompt: 2, output: 38, status: 2, source: "estimated"},
		{name: "missing terminal usage", wire: partial + terminal("response.completed", "completed", ""), prompt: 2, output: 38, status: 1, source: "estimated"},
		{name: "failed terminal without usage", wire: partial + terminal("response.failed", "failed", ""), prompt: 2, output: 38, status: 2, source: "estimated"},
		{name: "measured completion", wire: partial + terminal("response.completed", "completed", measuredUsage), prompt: 10, output: 50, cached: 4, reasoning: 48, status: 1, source: "upstream_adapted"},
		{name: "terminal delivery failure", wire: partial + terminal("response.completed", "completed", measuredUsage), cancelLast: true, prompt: 10, output: 50, cached: 4, reasoning: 48, status: 3, source: "upstream_adapted"},
		{name: "explicit terminal zero", wire: partial + terminal("response.completed", "completed", zeroUsage), status: 1, source: "upstream_adapted"},
		{name: "invalid terminal zero", wire: partial + terminal("response.completed", "failed", zeroUsage), prompt: 2, output: 38, status: 2, source: "estimated"},
		{name: "placeholder after measured usage", wire: partial + frame(`{"type":"response.in_progress","response":{"id":"r","status":"in_progress","usage":{"input_tokens":3,"output_tokens":1}}}`) + progress, cancelLast: true, prompt: 3, output: 1, status: 3, source: "upstream_adapted"},
		{name: "empty cancellation", wire: prelude, cancelLast: true, status: 3, source: "unknown"},
		{name: "empty EOF", wire: prelude, status: 2, source: "unknown"},
	}
	for _, kind := range []string{"response.output_text.delta", "response.reasoning_summary_text.delta", "response.function_call_arguments.delta", "response.custom_tool_call_input.delta", "response.refusal.delta"} {
		tests = append(tests, testCase{name: kind + " disconnect", wire: prelude + delta(kind, "12345678"), cancelLast: true, prompt: 2, output: 2, status: 3, source: "estimated"})
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			previous := upstreamHTTPClient
			t.Cleanup(func() { upstreamHTTPClient = previous })
			calls := 0
			upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				var body io.Reader = strings.NewReader(tc.wire)
				if tc.readFailure {
					body = io.MultiReader(body, iotest.ErrReader(io.ErrUnexpectedEOF))
				}
				return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(body)}, nil
			})}
			for range 2 {
				responsesTestChannel(t, "https://responses-billing.test", channel.ChannelTypeOpenAI)
			}
			u := newUser(t, "responses-placeholder", common.RoleUser, 10000000)
			token := mustToken(t, u.ID, 1000000)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			writes := 0
			w := &responsesObservedWriter{ResponseRecorder: httptest.NewRecorder()}
			w.beforeWrite = func(p []byte) error {
				writes++
				if tc.cancelLast && writes == strings.Count(tc.wire, "\n\n") {
					cancel()
					return io.ErrClosedPipe
				}
				return nil
			}
			r := responsesTestRequest(token.PlaintextKey(), `{"model":"gpt-4o","input":"12345678","stream":true,"store":false,"max_output_tokens":300}`).WithContext(ctx)
			middleware.RequestLog(responsesTestHandler()).ServeHTTP(w, r)
			if calls != 1 || w.Code != http.StatusOK {
				t.Fatalf("stream was retried or rejected: calls=%d status=%d body=%s", calls, w.Code, w.Body)
			}
			if tc.status == 1 && w.Body.String() != tc.wire {
				t.Fatal("successful stream bytes changed")
			}
			assertResponsesBill(t, u, token, tc.prompt, tc.output, tc.status)
			logs, _, err := model.ListLogs(u.ID, 1, 10, "")
			if err != nil || len(logs) != 1 {
				t.Fatal(logs, err)
			}
			entry := logs[0]
			if entry.UsageSource != tc.source || tc.cancelLast && entry.ErrorCode != "request_cancelled" {
				t.Fatalf("incorrect billing provenance or cancellation: %+v", entry)
			}
			usage := &relay.Usage{PromptTokens: tc.prompt, CompletionTokens: tc.output, PromptTokensDetails: &dto.PromptTokensDetails{CachedTokens: tc.cached}, CompletionTokensDetails: &dto.CompletionTokensDetails{ReasoningTokens: tc.reasoning}}
			want := relay.ComputeUsageNano(relay.NewPriceDataWithUserGroup("gpt-4o", "default", "default"), usage)
			if got := common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano).Int64(); got != want {
				t.Fatalf("charge = %d nano, want %d", got, want)
			}
			var account model.MoneyAccount
			if err := model.DB.First(&account, "user_id = ?", u.ID).Error; err != nil || account.ReservedNano != "0" || account.SpentNano != fmt.Sprint(want) {
				t.Fatalf("account does not match settlement: %+v, %v", account, err)
			}
			var charges int64
			if err := model.DB.Model(&model.MoneyEntry{}).Where("user_id = ? AND kind = 'consumption'", u.ID).Count(&charges).Error; err != nil || charges > 1 || want > 0 && charges != 1 {
				t.Fatalf("incorrect consumption entries: %d, %v", charges, err)
			}
		})
	}
}
