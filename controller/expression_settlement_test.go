package controller

import (
	"context"
	"encoding/json"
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
	"starhub/relay"
	"starhub/relay/dto"
	"starhub/service"
	"starhub/setting"
)

func TestExpressionTerminalFailureRefundsFrozenBillAcrossProtocols(t *testing.T) {
	for _, tc := range []struct {
		name, path, body, response string
		kind                       int
		inbound                    dto.InboundFormat
		handler                    http.HandlerFunc
	}{
		{"Chat", "/v1/chat/completions", `{"model":"expr-terminal","messages":[{"role":"user","content":"ping"}],"max_tokens":16}`, `{"id":"fixture","choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2000,"completion_tokens":1}}`, 1, dto.InboundOpenAI, RelayChat},
		{"Responses", "/v1/responses", `{"model":"expr-terminal","input":"ping","max_output_tokens":16}`, `{"id":"fixture","object":"response","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}],"usage":{"input_tokens":2000,"output_tokens":1}}`, 1, dto.InboundOpenAI, RelayResponses},
		{"Claude", "/v1/messages", `{"model":"expr-terminal","messages":[{"role":"user","content":"ping"}],"max_tokens":16}`, `{"id":"fixture","type":"message","role":"assistant","content":[{"type":"text","text":"OK"}],"stop_reason":"end_turn","usage":{"input_tokens":2000,"output_tokens":1}}`, 14, dto.InboundClaude, RelayClaudeChat},
		{"Gemini", "/v1beta/models/expr-terminal:generateContent", `{"contents":[{"parts":[{"text":"ping"}]}],"generationConfig":{"maxOutputTokens":16}}`, `{"candidates":[{"content":{"parts":[{"text":"OK"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":2000,"candidatesTokenCount":1}}`, 25, dto.InboundGemini, RelayGemini},
		{"Image", "/v1/images/generations", `{"model":"expr-terminal","prompt":"ping","n":1,"size":"1024x1024"}`, `{"data":[{"url":"https://example.test/image.png"}],"usage":{"input_tokens":2000,"output_tokens":1,"total_tokens":2001}}`, 1, dto.InboundOpenAI, RelayImageGenerations},
	} {
		for _, storageMode := range []int{0, 1, 2, 3} {
			storageFailure := storageMode != 0
			t.Run(fmt.Sprintf("%s/storageMode=%d", tc.name, storageMode), func(t *testing.T) {
				newTestDB(t)
				var hits atomic.Int64
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					hits.Add(1)
					w.Header().Set("Content-Type", "application/json")
					fmt.Fprint(w, tc.response)
				}))
				defer server.Close()
				ch := &model.Channel{Name: "expression terminal", Type: tc.kind, Models: "expr-terminal", BaseURL: server.URL, Key: "fixture", Group: "default", Status: 1}
				if err := model.InsertChannel(ch); err != nil {
					t.Fatal(err)
				}
				const expression = "prompt_tokens < 1000 ? 0.01 : 1 / 0"
				if _, err := model.SaveOption(setting.OptionKeyModelPriceExpr, `{"expr-terminal":"`+expression+`"}`, 1); err != nil {
					t.Fatal(err)
				}
				if err := model.LoadOptionsToSettings(); err != nil {
					t.Fatal(err)
				}
				user := newUser(t, "expression-terminal", common.RoleUser, 1000000)
				token := mustToken(t, user.ID, 1000000)
				var logCreates atomic.Int64
				if storageFailure {
					model.DB.Callback().Create().Before("gorm:create").Register("expression:fail-log", func(tx *gorm.DB) {
						if tx.Statement.Schema != nil && ((tx.Statement.Schema.Name == "Log" && storageMode != 3 && (storageMode == 1 || logCreates.Add(1) == 1)) || (tx.Statement.Schema.Name == "QuotaSettlement" && storageMode == 3)) {
							tx.AddError(errors.New("fixture log storage unavailable"))
						}
					})
					defer model.DB.Callback().Create().Remove("expression:fail-log")
				}
				handler := middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(tc.inbound)(tc.handler)))
				r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, r)
				if w.Code != 200 || hits.Load() != 1 {
					t.Fatalf("upstream response retried or lost: %d %s hits=%d", w.Code, w.Body, hits.Load())
				}
				pending, err := model.ListPendingQuotaSettlements(10)
				if err != nil {
					t.Fatal(err)
				}
				if storageFailure {
					if storageMode == 3 {
						anchors, err := model.ListUnmaterializedQuotaSettlements(10)
						if err != nil || len(pending) != 0 || len(anchors) != 1 || !strings.Contains(anchors[0].SettlementSnapshot, "pricing_expression_failed") {
							t.Fatalf("missing reservation recovery anchor: %+v %+v %v", pending, anchors, err)
						}
					} else if len(pending) != 1 || !strings.Contains(pending[0].Payload, "pricing_expression_failed") {
						t.Fatalf("missing durable refund: %+v", pending)
					}
					after, _ := model.GetUserByID(user.ID)
					if after.Quota >= user.Quota {
						t.Fatal("failed application was refunded outside its durable intent")
					}
					model.DB.Callback().Create().Remove("expression:fail-log")
					if _, err := model.SaveOption(setting.OptionKeyModelPriceExpr, `{"expr-terminal":"0.5"}`, 1); err != nil {
						t.Fatal(err)
					}
					if err := model.LoadOptionsToSettings(); err != nil {
						t.Fatal(err)
					}
					for i := 0; i < 2; i++ {
						if storageMode == 3 {
							service.RetryPendingQuotaSettlementsOnce(context.Background())
						} else if err := relay.RetryQuotaSettlement(pending[0].ID); err != nil {
							t.Fatal(err)
						}
					}
				} else if len(pending) != 0 {
					t.Fatal("successful refund left pending work")
				}
				after, _ := model.GetUserByID(user.ID)
				key, _ := model.GetTokenByID(token.ID)
				if after.Quota != user.Quota || after.QuotaRemainderNano != 0 || after.UsedQuota != 0 || key.RemainQuota != token.RemainQuota || key.UsedQuota != 0 {
					t.Fatalf("terminal failure collected a different price: %+v %+v", after, key)
				}
				logs, total, err := model.ListLogs(user.ID, 1, 10, "")
				if err != nil || total != 1 {
					t.Fatalf("duplicate or missing log: %+v %d %v", logs, total, err)
				}
				entry := logs[0]
				if entry.Status != 2 || entry.ErrorCode != "pricing_expression_failed" || entry.Quota != 0 || entry.QuotaRemainderNano != 0 || entry.PromptTokens != 2000 {
					t.Fatalf("invalid frozen failure: %+v", entry)
				}
				var evidence relay.BillingEvidence
				if json.Unmarshal([]byte(entry.BillingEvidence), &evidence) != nil || evidence.Error != "pricing_expression_failed" || evidence.Price.PriceExpr != expression || evidence.Usage.PromptTokens != 2000 {
					t.Fatal("failure lost the original price or usage")
				}
				if _, err := relay.RecomputeBilledNano(&entry); !errors.Is(err, relay.ErrPricingExpression) {
					t.Fatal("failed frozen expression was recomputed as a valid price")
				}
				if err := model.VerifyMoneyLedger(user.ID); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}
