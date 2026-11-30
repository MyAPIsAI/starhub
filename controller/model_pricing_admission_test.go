package controller

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"gorm.io/gorm"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestMigratedModelPricingBlocksStaleProcessesAcrossProtocols(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		kind                 int
		path, body, response string
		inbound              dto.InboundFormat
		handler              http.HandlerFunc
	}{
		{"Chat", 1, "/v1/chat/completions", `{"model":"pricing-new","messages":[{"role":"user","content":"ping"}],"max_tokens":16}`, `{"id":"fixture","model":"pricing-new","choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1000000,"completion_tokens":0}}`, dto.InboundOpenAI, RelayChat},
		{"Responses", 1, "/v1/responses", `{"model":"pricing-new","input":"ping","max_output_tokens":16}`, `{"id":"fixture","object":"response","model":"pricing-new","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}],"usage":{"input_tokens":1000000,"output_tokens":0}}`, dto.InboundOpenAI, RelayResponses},
		{"Claude", 14, "/v1/messages", `{"model":"pricing-new","messages":[{"role":"user","content":"ping"}],"max_tokens":16}`, `{"id":"fixture","type":"message","model":"pricing-new","role":"assistant","content":[{"type":"text","text":"OK"}],"stop_reason":"end_turn","usage":{"input_tokens":1000000,"output_tokens":0}}`, dto.InboundClaude, RelayClaudeChat},
		{"Gemini", 25, "/v1beta/models/pricing-new:generateContent", `{"contents":[{"parts":[{"text":"ping"}]}],"generationConfig":{"maxOutputTokens":16}}`, `{"candidates":[{"content":{"parts":[{"text":"OK"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1000000,"candidatesTokenCount":0}}`, dto.InboundGemini, RelayGemini},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			var calls atomic.Int64
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprint(w, tc.response)
			}))
			defer server.Close()
			ch := &model.Channel{Name: "pricing fixture", Type: tc.kind, Key: "fixture", BaseURL: server.URL, Models: "pricing-old", Group: "default", Status: 1}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			if _, err := model.SaveOption(setting.OptionKeyModelRatio, `{"pricing-old":2}`, 1); err != nil {
				t.Fatal(err)
			}
			if err := model.LoadOptionsToSettings(); err != nil {
				t.Fatal(err)
			}
			user := newUser(t, "pricing-fixture", common.RoleUser, 10_000_000)
			token := mustToken(t, user.ID, 10_000_000)
			plan, err := model.PreviewModelIdentifier(context.Background(), "pricing-old", "pricing-new")
			if err != nil {
				t.Fatal(err)
			}
			failReload := true
			model.DB.Callback().Query().Before("gorm:query").Register("pricing-controller:reload", func(tx *gorm.DB) {
				_, hasWhere := tx.Statement.Clauses["WHERE"]
				if failReload && tx.Statement.Table == "options" && !hasWhere {
					tx.AddError(errors.New("fixture reload failed"))
				}
			})
			defer model.DB.Callback().Query().Remove("pricing-controller:reload")
			receipt, err := model.CorrectModelIdentifier(context.Background(), "pricing-old", "pricing-new", plan.Digest, 1)
			if err != nil || !receipt.Committed || receipt.PricingReady {
				t.Fatalf("receipt %+v %v", receipt, err)
			}
			handler := middleware.TokenAuth(middleware.Distribute(tc.inbound)(tc.handler))
			send := func() *httptest.ResponseRecorder {
				r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, r)
				return w
			}
			blocked := send()
			if blocked.Code != 503 || !strings.Contains(blocked.Body.String(), model.ErrPricingNotReady.Error()) || calls.Load() != 0 {
				t.Fatalf("stale process sent upstream: %d %s calls=%d", blocked.Code, blocked.Body, calls.Load())
			}
			var holds int64
			model.DB.Model(&model.QuotaReservation{}).Count(&holds)
			unchanged, _ := model.GetUserByID(user.ID)
			if holds != 0 || unchanged.Quota != user.Quota || unchanged.QuotaRemainderNano != 0 {
				t.Fatal("blocked pricing moved money")
			}
			failReload = false
			response := send()
			if response.Code != 200 || calls.Load() != 1 {
				t.Fatalf("recovery failed: %d %s calls=%d", response.Code, response.Body, calls.Load())
			}
			logs, _, err := model.ListLogs(user.ID, 1, 10, "")
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, entry := range logs {
				if entry.QuotaReservationID != "" && entry.PromptTokens == 1_000_000 {
					found = true
					if entry.PriceVersion < receipt.PricingVersion || common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano).Int64() != 2_000_000_000 {
						t.Fatalf("wrong recovered bill: %+v", entry)
					}
				}
			}
			if !found {
				t.Fatal("missing recovered bill")
			}
		})
	}
}
