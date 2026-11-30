package main

import (
	"context"
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"net/http"
	"net/http/httptest"
	"starhub/service"
	"strings"
	"testing"
	"time"

	"starhub/model"
	"starhub/relay"
)

func TestRealtimeExpressionFailureRefundsOriginalReservation(t *testing.T) {
	for _, storageKind := range []string{"normal", "Log", "QuotaSettlement"} {
		t.Run(storageKind, func(t *testing.T) {
			env := setupRelayApp(t)
			const expression = "prompt_tokens == 0 ? 0.01 : 1 / 0"
			setOption(t, env, "model_price_expr", `{"gpt-4o":"`+expression+`"}`)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				connection, err := relay.WSAccept(w, r)
				if err != nil {
					return
				}
				defer connection.Close()
				connection.SetReadDeadline(5 * time.Second)
				if _, err := connection.ReadFrame(); err != nil {
					return
				}
				_ = connection.WriteFrame(relay.WSOpText, []byte(`{"type":"response.done","response":{"usage":{"input_tokens":2000,"output_tokens":1}}}`))
			}))
			defer upstream.Close()
			createChannelID(t, env, map[string]any{"name": "Expression realtime", "key": upstreamKey, "base_url": upstream.URL, "models": "gpt-4o"})
			before, err := model.GetUserByID(env.rootID)
			if err != nil {
				t.Fatal(err)
			}

			if storageKind != "normal" {
				model.DB.Callback().Create().Before("gorm:create").Register("realtime:storage-failure", func(tx *gorm.DB) {
					if tx.Statement.Schema != nil && tx.Statement.Schema.Name == storageKind {
						tx.AddError(errors.New("realtime fixture storage failure"))
					}
				})
				defer model.DB.Callback().Create().Remove("realtime:storage-failure")
			}
			connection, err := relay.DialWebSocket("ws"+strings.TrimPrefix(env.base, "http")+"/v1/realtime?model=gpt-4o", http.Header{"Authorization": []string{"Bearer " + env.apiKey}})
			if err != nil {
				t.Fatal(err)
			}
			defer connection.Close()
			connection.SetReadDeadline(5 * time.Second)
			if err := connection.WriteFrame(relay.WSOpText, []byte("synthetic-local-input")); err != nil {
				t.Fatal(err)
			}
			frame, err := connection.ReadFrame()
			if err != nil || !strings.Contains(string(frame.Data), "response.done") {
				t.Fatalf("missing terminal usage: %s %v", frame.Data, err)
			}
			connection.Close()

			if storageKind != "normal" {
				wait := time.Now().Add(5 * time.Second)
				for {
					intents, _ := model.ListPendingQuotaSettlements(10)
					anchors, _ := model.ListUnmaterializedQuotaSettlements(10)
					if (storageKind == "Log" && len(intents) == 1) || (storageKind == "QuotaSettlement" && len(anchors) == 1) {
						break
					}
					if time.Now().After(wait) {
						t.Fatal("missing realtime recovery work")
					}
					time.Sleep(10 * time.Millisecond)
				}
				held, _ := model.GetUserByID(env.rootID)
				if held.Quota >= before.Quota {
					t.Fatal("realtime reservation escaped durable owner")
				}
				model.DB.Callback().Create().Remove("realtime:storage-failure")
				setOption(t, env, "model_price_expr", `{"gpt-4o":"0.5"}`)
				service.RetryPendingQuotaSettlementsOnce(context.Background())
				service.RetryPendingQuotaSettlementsOnce(context.Background())
			}
			deadline := time.Now().Add(5 * time.Second)
			for {
				logs, count, err := model.ListLogs(env.rootID, 1, 10, "")
				if err != nil {
					t.Fatal(err)
				}
				if count == 1 {
					entry := logs[0]
					var evidence relay.BillingEvidence
					if entry.Status != 2 || entry.Quota != 0 || entry.QuotaRemainderNano != 0 || entry.ErrorCode != "pricing_expression_failed" || entry.PromptTokens != 2000 || json.Unmarshal([]byte(entry.BillingEvidence), &evidence) != nil || evidence.Price.PriceExpr != expression {
						t.Fatalf("realtime failure was repriced or lost evidence: %+v", entry)
					}
					after, _ := model.GetUserByID(env.rootID)
					if after.Quota != before.Quota || after.QuotaRemainderNano != before.QuotaRemainderNano || after.UsedQuota != before.UsedQuota {
						t.Fatal("realtime failure collected a replacement tariff")
					}
					if err := model.VerifyMoneyLedger(env.rootID); err != nil {
						t.Fatal(err)
					}
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("realtime expression failure never settled")
				}
				time.Sleep(10 * time.Millisecond)
			}

		})
	}
}
