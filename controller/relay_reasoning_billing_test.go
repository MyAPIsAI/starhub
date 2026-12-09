package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

func TestReasoningStreamDisconnectBilling(t *testing.T) {
	for _, field := range []string{"reasoning_content", "reasoning"} {
		for _, scenario := range []string{"cancel_reasoning", "cancel_after_text", "upstream_eof", "complete", "empty_cancel"} {
			t.Run(field+"/"+scenario, func(t *testing.T) {
				newTestDB(t)
				var wire strings.Builder
				fmt.Fprint(&wire, "data: {\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\"}}]}\n\n")
				if scenario != "empty_cancel" {
					for range 25 {
						fmt.Fprintf(&wire, "data: {\"choices\":[{\"index\":0,\"delta\":{%q:\"abcdefghijklmnop\"}}]}\n\n", field)
					}
				}
				if scenario == "cancel_after_text" {
					fmt.Fprint(&wire, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"done\"}}]}\n\n")
				}
				if scenario == "complete" {
					fmt.Fprint(&wire, "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"length\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":300,\"completion_tokens_details\":{\"reasoning_tokens\":298}}}\n\ndata: [DONE]\n\n")
				}
				previous := upstreamHTTPClient
				t.Cleanup(func() { upstreamHTTPClient = previous })
				calls := 0
				upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
					calls++
					return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(wire.String()))}, nil
				})}
				responsesTestChannel(t, "https://reasoning.test", channel.ChannelTypeOpenAI)
				u := newUser(t, "reasoning-bill", common.RoleUser, 10000000)
				token := mustToken(t, u.ID, 1000000)
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				r := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","stream":true,"max_tokens":300,"messages":[{"role":"user","content":"hello"}]}`)).WithContext(ctx)
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				fragments := 0
				w := &responsesObservedWriter{ResponseRecorder: httptest.NewRecorder()}
				w.beforeWrite = func(p []byte) error {
					if strings.Contains(string(p), `"`+field+`":`) {
						fragments++
					}
					if scenario == "cancel_reasoning" && fragments == 25 || scenario == "cancel_after_text" && strings.Contains(string(p), `"content":"done"`) || scenario == "empty_cancel" {
						cancel()
						return io.ErrClosedPipe
					}
					return nil
				}
				middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))).ServeHTTP(w, r)
				if calls != 1 {
					t.Fatalf("upstream calls = %d, want 1", calls)
				}
				prompt, completion, status := int64(2), int64(100), 3
				if scenario == "cancel_after_text" {
					completion = 101
				}
				if scenario == "upstream_eof" {
					status = 2
				}
				if scenario == "complete" {
					prompt, completion, status = 10, 300, 1
				}
				if scenario == "empty_cancel" {
					prompt, completion = 0, 0
				}
				assertResponsesBill(t, u, token, prompt, completion, status)
				logs, _, err := model.ListLogs(u.ID, 1, 10, "")
				if err != nil || len(logs) != 1 {
					t.Fatal(logs, err)
				}
				wantCharge := relay.ComputeUsageNano(relay.NewPriceDataWithUserGroup("gpt-4o", "default", "default"), &relay.Usage{PromptTokens: prompt, CompletionTokens: completion})
				if got := common.QuotaMoney(logs[0].Quota, logs[0].QuotaRemainderNano).Int64(); got != wantCharge {
					t.Fatalf("charge = %d nano, want %d", got, wantCharge)
				}
				wantSource := "estimated"
				if scenario == "complete" {
					wantSource = "upstream"
				}
				if scenario != "empty_cancel" && logs[0].UsageSource != wantSource {
					t.Fatalf("usage source = %q, want %q", logs[0].UsageSource, wantSource)
				}
				var account model.MoneyAccount
				if err := model.DB.First(&account, "user_id = ?", u.ID).Error; err != nil || account.ReservedNano != "0" || account.SpentNano != fmt.Sprint(wantCharge) {
					t.Fatalf("account does not match settled usage: %+v, %v", account, err)
				}
				var charges int64
				if err := model.DB.Model(&model.MoneyEntry{}).Where("user_id = ? AND kind = 'consumption'", u.ID).Count(&charges).Error; err != nil {
					t.Fatal(err)
				}
				wantCharges := int64(1)
				if scenario == "empty_cancel" {
					wantCharges = 0
				}
				if charges != wantCharges {
					t.Fatalf("consumption entries = %d, want %d", charges, wantCharges)
				}
			})
		}
	}
}
