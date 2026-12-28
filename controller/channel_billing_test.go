package controller

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
	"strings"
	"testing"
)

func TestChannelBillingBackgroundResponsesFreezeAndSettleOnce(t *testing.T) {
	for _, outcome := range []string{"empty", "filtered", "cancelled", "delivered"} {
		t.Run(outcome, func(t *testing.T) {
			newTestDB(t)
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.Method == "POST" {
					io.WriteString(w, `{"id":"resp_policy_bg","model":"gpt-4o","status":"queued","background":true,"store":true}`)
					return
				}
				status, output, extra := "completed", `[]`, ""
				if outcome == "filtered" {
					status, extra = "failed", `,"error":{"code":"content_policy_violation"}`
				}
				if outcome == "cancelled" {
					status = "cancelled"
				}
				if outcome == "delivered" {
					output = `[{"type":"message","content":[{"type":"output_text","text":"answer"}]}]`
				}
				fmt.Fprintf(w, `{"id":"resp_policy_bg","model":"gpt-4o","status":%q,"output":%s,"usage":{"input_tokens":10,"output_tokens":5}%s}`, status, output, extra)
			}))
			defer up.Close()
			ch := responsesTestChannel(t, up.URL, channel.ChannelTypeOpenAI)
			ch.BillingPolicy = common.ChannelBillingPolicy{EmptyResponse: true, ContentFiltered: true, Interrupted: true}
			if err := model.UpdateChannel(ch); err != nil {
				t.Fatal(err)
			}
			u := newUser(t, "bg-policy", common.RoleUser, 10000000)
			token := mustToken(t, u.ID, 1000000)
			w := httptest.NewRecorder()
			responsesTestHandler().ServeHTTP(w, responsesTestRequest(token.PlaintextKey(), `{"model":"gpt-4o","input":"hello","background":true,"store":true,"max_output_tokens":20}`))
			if w.Code != 200 {
				t.Fatalf("submission: %d %s", w.Code, w.Body)
			}
			var tasks []model.Task
			if err := model.DB.Where("platform = ?", "responses").Find(&tasks).Error; err != nil || len(tasks) != 1 {
				t.Fatalf("task missing: %+v %v", tasks, err)
			}
			ch.BillingPolicy = common.ChannelBillingPolicy{}
			if err := model.UpdateChannel(ch); err != nil {
				t.Fatal(err)
			}
			finished, err := service.PollTask(context.Background(), &tasks[0])
			if err != nil {
				t.Fatal(err)
			}
			if _, err := service.PollTask(context.Background(), finished); err != nil {
				t.Fatal(err)
			}
			want := map[string]string{"empty": "empty_response", "filtered": "content_filtered", "cancelled": "interrupted"}[outcome]
			assertChannelPolicyLog(t, u.ID, want, w.Code)
			logs, _, _ := model.ListLogs(u.ID, 1, 10, "")
			if logs[0].PromptTokens != 10 || logs[0].CompletionTokens != 5 {
				t.Fatal("exemption erased usage", logs[0])
			}
		})
	}
}

func TestChannelBillingPolicyHTTPSettlement(t *testing.T) {
	for _, api := range []string{"chat-json", "chat-stream", "responses-json", "responses-stream"} {
		for _, outcome := range []string{"empty", "filtered", "output", "tool", "length", "interrupted"} {
			if outcome == "interrupted" && !strings.HasSuffix(api, "stream") {
				continue
			}
			for _, enabled := range []bool{false, true} {
				t.Run(fmt.Sprintf("%s/%s/%t", api, outcome, enabled), func(t *testing.T) {
					newTestDB(t)
					isResponses := strings.HasPrefix(api, "responses")
					stream := strings.HasSuffix(api, "stream")
					wire := channelPolicyTestWire(isResponses, stream, outcome)
					calls := 0
					up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						calls++
						if stream {
							w.Header().Set("Content-Type", "text/event-stream")
						} else {
							w.Header().Set("Content-Type", "application/json")
						}
						fmt.Fprint(w, wire)
					}))
					defer up.Close()
					ch := responsesTestChannel(t, up.URL, channel.ChannelTypeOpenAI)
					ch.BillingPolicy = common.ChannelBillingPolicy{EmptyResponse: enabled, ContentFiltered: enabled, Interrupted: enabled}
					if err := model.UpdateChannel(ch); err != nil {
						t.Fatal(err)
					}
					u := newUser(t, "channel-policy", common.RoleUser, 10000000)
					token := mustToken(t, u.ID, 1000000)
					w := httptest.NewRecorder()
					var handler http.Handler
					var request *http.Request
					if isResponses {
						request = responsesTestRequest(token.PlaintextKey(), fmt.Sprintf(`{"model":"gpt-4o","input":"hello","max_output_tokens":20,"store":false,"stream":%t}`, stream))
						handler = responsesTestHandler()
					} else {
						request = httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(fmt.Sprintf(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}],"max_tokens":20,"stream":%t}`, stream)))
						request.Header.Set("Content-Type", "application/json")
						request.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
						handler = middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))
					}
					middleware.RequestLog(handler).ServeHTTP(w, request)
					if calls != 1 || w.Code != 200 {
						t.Fatalf("request retried or rejected: calls=%d code=%d body=%s", calls, w.Code, w.Body)
					}
					logs, n, err := model.ListLogs(u.ID, 1, 10, "")
					if err != nil || n != 1 {
						t.Fatalf("logs: %+v %v", logs, err)
					}
					entry := logs[0]
					wantReason := ""
					if enabled {
						switch outcome {
						case "empty":
							wantReason = "empty_response"
						case "filtered":
							wantReason = "content_filtered"
						case "interrupted":
							wantReason = "interrupted"
						}
					}
					fee := common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano)
					if entry.BillingExemption != wantReason || wantReason != "" && fee.Sign() != 0 || wantReason == "" && fee.Sign() <= 0 || entry.PromptTokens != 10 {
						t.Fatalf("wrong policy settlement: reason=%q want=%q fee=%s entry=%+v", entry.BillingExemption, wantReason, fee, entry)
					}
					if value, err := relay.RecomputeBilledNano(&entry); err != nil || value != fee.String() {
						t.Fatalf("frozen evidence not reproducible: value=%s error=%v evidence=%s", value, err, entry.BillingEvidence)
					}
					var account model.MoneyAccount
					if err := model.DB.First(&account, "user_id = ?", u.ID).Error; err != nil || account.ReservedNano != "0" || account.SpentNano != fee.String() {
						t.Fatalf("reservation not released: %+v %v", account, err)
					}
					afterToken, err := model.GetTokenByID(token.ID)
					if err != nil || common.QuotaMoney(afterToken.UsedQuota, afterToken.UsedQuotaRemainderNano).String() != fee.String() {
						t.Fatalf("token accounting mismatch: %+v %v", afterToken, err)
					}
				})
			}
		}
	}
}

func channelPolicyTestWire(responses, stream bool, outcome string) string {
	content := "hello"
	finish := "stop"
	if outcome == "empty" || outcome == "filtered" {
		content = ""
	}
	if outcome == "filtered" {
		finish = "content_filter"
	}
	if outcome == "length" {
		finish = "length"
	}
	if !responses {
		message := fmt.Sprintf(`{"content":%q}`, content)
		if outcome == "tool" {
			message = `{"content":null,"tool_calls":[{"id":"call","type":"function","function":{"name":"lookup","arguments":"{}"}}]}`
			finish = "tool_calls"
		}
		if !stream {
			return fmt.Sprintf(`{"choices":[{"message":%s,"finish_reason":%q}],"usage":{"prompt_tokens":10,"completion_tokens":5}}`, message, finish)
		}
		wire := fmt.Sprintf("data: {\"choices\":[{\"index\":0,\"delta\":%s}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5}}\n\n", message)
		if outcome == "interrupted" {
			return wire
		}
		return wire + fmt.Sprintf("data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":%q}]}\n\ndata: [DONE]\n\n", finish)
	}
	status := "completed"
	details := ""
	if outcome == "filtered" {
		status = "incomplete"
		details = `,"incomplete_details":{"reason":"content_filter"}`
	}
	if outcome == "length" {
		status = "incomplete"
		details = `,"incomplete_details":{"reason":"max_output_tokens"}`
	}
	output := fmt.Sprintf(`[{"type":"message","role":"assistant","content":[{"type":"output_text","text":%q}]}]`, content)
	if outcome == "empty" || outcome == "filtered" {
		output = `[]`
	}
	if outcome == "tool" {
		output = `[{"type":"function_call","call_id":"call","name":"lookup","arguments":"{}"}]`
	}
	response := fmt.Sprintf(`{"id":"resp_policy","status":%q,"output":%s%s,"usage":{"input_tokens":10,"output_tokens":5}}`, status, output, details)
	if !stream {
		return response
	}
	if outcome == "interrupted" {
		return "data: {\"type\":\"response.in_progress\",\"response\":{\"id\":\"resp_policy\",\"status\":\"in_progress\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n"
	}
	return fmt.Sprintf("data: {\"type\":%q,\"response\":%s}\n\n", "response."+status, response)
}

func TestChannelProtocolRestrictionSkipsBeforeSending(t *testing.T) {
	newTestDB(t)
	calls := 0
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		io.WriteString(w, channelPolicyTestWire(false, false, "output"))
	}))
	defer up.Close()
	blocked := responsesTestChannel(t, up.URL, channel.ChannelTypeOpenAI)
	blocked.SupportedProtocols = []string{"Gemini"}
	if err := model.UpdateChannel(blocked); err != nil {
		t.Fatal(err)
	}
	u := newUser(t, "blocked-format", common.RoleUser, 10000000)
	token := mustToken(t, u.ID, 1000000)
	r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}]}`))
	r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat))).ServeHTTP(w, r)
	if calls != 0 || w.Code == 200 {
		t.Fatalf("disallowed format sent upstream: calls=%d code=%d", calls, w.Code)
	}
}

func TestChannelBillingPolicyIsFrozenForExecutingAttempt(t *testing.T) {
	newTestDB(t)
	var channelID int64
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := model.DB.Model(&model.Channel{}).Where("id = ?", channelID).Update("billing_policy", `{"empty_response":false,"content_filtered":false,"interrupted":false}`).Error; err != nil {
			t.Error(err)
		}
		io.WriteString(w, channelPolicyTestWire(false, false, "empty"))
	}))
	defer up.Close()
	ch := responsesTestChannel(t, up.URL, channel.ChannelTypeOpenAI)
	ch.BillingPolicy.EmptyResponse = true
	if err := model.UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	channelID = ch.ID
	u := newUser(t, "frozen-attempt", common.RoleUser, 10000000)
	token := mustToken(t, u.ID, 1000000)
	r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}]}`))
	r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))).ServeHTTP(w, r)
	logs, n, err := model.ListLogs(u.ID, 1, 10, "")
	if w.Code != 200 || err != nil || n != 1 || logs[0].BillingExemption != "empty_response" || logs[0].Quota != 0 {
		t.Fatalf("running attempt repriced using updated settings: %d %+v %v", w.Code, logs, err)
	}
}
