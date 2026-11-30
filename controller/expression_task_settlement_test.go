package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/common"
	"starhub/model"
	"starhub/pkg/taskplugin"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
	"starhub/setting"
)

func TestTaskExpressionFailureFreezesRefundBeforeRetry(t *testing.T) {
	for _, kind := range []string{"native", "plugin", "background-response"} {
		t.Run(kind, func(t *testing.T) {
			var gets atomic.Int64
			var task *model.Task
			var user *model.User
			var token *model.Token
			expression := "task_status == 1 ? 0.1 : 1 / 0"
			if kind == "plugin" {
				f := newPluginPollingFixture(t, func(w http.ResponseWriter, r *http.Request) {
					gets.Add(1)
					fmt.Fprint(w, `{"status":"completed","seconds":6,"video":{"url":"https://example.test/delivered.mp4"}}`)
				}, false)
				task, user, token = f.task, f.user, f.token
				expression = "seconds == 8 ? 0.1 : 1 / 0"
				pd := relay.NewPriceData("sora-2", "default")
				pd.PriceExpr = expression
				raw, _ := json.Marshal(relay.PluginTaskPricingSnapshot{PriceData: *pd, Usage: taskplugin.Usage{Seconds: 8, N: 2}})
				task.PricingMeta = string(raw)
				if err := model.DB.Model(task).Update("pricing_meta", task.PricingMeta).Error; err != nil {
					t.Fatal(err)
				}
			} else {
				newTestDB(t)
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					if kind == "background-response" {
						if r.Method == "POST" {
							fmt.Fprint(w, `{"id":"resp_expr","status":"queued","store":true}`)
							return
						}
						gets.Add(1)
						fmt.Fprint(w, `{"id":"resp_expr","status":"completed","output":[],"usage":{"input_tokens":2000,"output_tokens":1}}`)
						return
					}
					gets.Add(1)
					fmt.Fprint(w, `{"id":"task_expr","status":"cancelled","progress":100}`)
				}))
				defer server.Close()
				user = newUser(t, "expression-task", common.RoleUser, 1000000)
				token = mustToken(t, user.ID, 1000000)
				if kind == "background-response" {
					expression = "prompt_tokens < 1000 ? 0.01 : 1 / 0"
					responsesTestChannel(t, server.URL, 1)
					if _, err := model.SaveOption(setting.OptionKeyModelPriceExpr, `{"gpt-4o":"`+expression+`"}`, 1); err != nil {
						t.Fatal(err)
					}
					if err := model.LoadOptionsToSettings(); err != nil {
						t.Fatal(err)
					}
					w := httptest.NewRecorder()
					responsesTestHandler().ServeHTTP(w, responsesTestRequest(token.PlaintextKey(), `{"model":"gpt-4o","input":"ping","background":true,"store":true}`))
					if w.Code != 200 {
						t.Fatal(w.Body.String())
					}
					task = &model.Task{}
					if err := model.DB.First(task, "platform = ?", "responses").Error; err != nil {
						t.Fatal(err)
					}
				} else {
					ch := &model.Channel{Name: "expression task", Type: 1, Key: "fixture", BaseURL: server.URL, Models: "sora-2", Group: "default", Status: 1}
					if err := model.InsertChannel(ch); err != nil {
						t.Fatal(err)
					}
					pd := relay.NewPriceData("sora-2", "default")
					pd.PriceExpr, pd.AmountUnit = expression, common.MoneyUnitNano
					id := common.NewNanoReservationID()
					pre, err := relay.PreConsumeQuotaAmount(user.ID, token.ID, false, 100000000, id)
					if err != nil {
						t.Fatal(err)
					}
					pricing := channel.TaskPricing{ExprVars: map[string]float64{"task_status": 1, "seconds": 8, "n": 2}}
					raw, _ := json.Marshal(relay.TaskBillingSnapshot{PriceData: *pd, Estimate: pricing})
					task = &model.Task{QuotaReservationID: id, TaskID: "task_expr", Platform: "sora", Status: "submitted", Action: "video", Model: "sora-2", UserID: user.ID, TokenID: token.ID, ChannelID: ch.ID, Group: "default", Quota: pre, RequestMeta: `{"model":"sora-2","prompt":"ping","seconds":8,"n":2}`, PricingMeta: string(raw)}
					if err := model.InsertTask(task); err != nil {
						t.Fatal(err)
					}
				}
			}
			if err := model.DB.Exec(`CREATE TRIGGER reject_expression_task_log BEFORE INSERT ON logs BEGIN SELECT RAISE(ABORT, 'fixture log failure'); END`).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := service.PollTask(context.Background(), task); err == nil {
				t.Fatal("expected storage failure")
			}
			stored, err := model.GetTaskByID(task.ID)
			if err != nil || stored.PendingStatus != dto.TaskStatusFailed || stored.PendingQuota != 0 || !strings.Contains(stored.PendingResultMeta, "pricing_expression_failed") {
				t.Fatalf("failed expression lost durable refund: %+v %v", stored, err)
			}
			if err := model.DB.Exec("DROP TRIGGER reject_expression_task_log").Error; err != nil {
				t.Fatal(err)
			}
			if err := setting.UpdatePricing(setting.OptionKeyModelPriceExpr, `{"sora-2":"100","gpt-4o":"100"}`); err != nil {
				t.Fatal(err)
			}
			for i := 0; i < 2; i++ {
				if _, err := service.PollTask(context.Background(), stored); err != nil {
					t.Fatal(err)
				}
			}
			after, _ := model.GetUserByID(user.ID)
			key, _ := model.GetTokenByID(token.ID)
			if after.Quota != user.Quota || after.QuotaRemainderNano != 0 || after.UsedQuota != 0 || key.RemainQuota != token.RemainQuota || key.UsedQuota != 0 || gets.Load() != 1 {
				t.Fatalf("retry repriced or repolled task: user=%+v token=%+v polls=%d", after, key, gets.Load())
			}
			logs, total, err := model.ListLogs(user.ID, 1, 10, "")
			if err != nil || total != 1 || logs[0].ErrorCode != "pricing_expression_failed" || logs[0].Status != 2 || logs[0].Quota != 0 {
				t.Fatalf("missing frozen task failure: %+v %v", logs, err)
			}
			var evidence relay.BillingEvidence
			if json.Unmarshal([]byte(logs[0].BillingEvidence), &evidence) != nil || evidence.Price.PriceExpr != expression || evidence.Error != "pricing_expression_failed" {
				t.Fatal("original task expression was not preserved")
			}
			if err := model.VerifyMoneyLedger(user.ID); err != nil {
				t.Fatal(err)
			}
		})
	}
}
