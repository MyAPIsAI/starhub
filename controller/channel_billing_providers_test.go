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
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestChannelBillingProviderNativeAndConverted(t *testing.T) {
	for _, provider := range []int{channel.ChannelTypeClaude, channel.ChannelTypeGemini} {
		for _, native := range []bool{false, true} {
			for _, stream := range []bool{false, true} {
				for _, outcome := range []string{"empty", "filtered", "opaque"} {
					t.Run(fmt.Sprintf("%d/native=%t/stream=%t/%s", provider, native, stream, outcome), func(t *testing.T) {
						newTestDB(t)
						up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
							if stream {
								w.Header().Set("Content-Type", "text/event-stream")
							}
							io.WriteString(w, channelPolicyProviderWire(provider, stream, outcome))
						}))
						defer up.Close()
						ch := responsesTestChannel(t, up.URL, provider)
						ch.BillingPolicy = common.ChannelBillingPolicy{EmptyResponse: true, ContentFiltered: true, Interrupted: true}
						if err := model.UpdateChannel(ch); err != nil {
							t.Fatal(err)
						}
						u := newUser(t, "provider-policy", common.RoleUser, 10000000)
						token := mustToken(t, u.ID, 1000000)
						inbound, path, handler := dto.InboundOpenAI, "/v1/chat/completions", http.HandlerFunc(RelayChat)
						if native && provider == channel.ChannelTypeClaude {
							inbound, path, handler = dto.InboundClaude, "/v1/messages", RelayClaudeChat
						}
						body := fmt.Sprintf(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}],"max_tokens":20,"stream":%t}`, stream)
						r := httptest.NewRequest("POST", path, strings.NewReader(body))
						r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
						r.Header.Set("Content-Type", "application/json")
						var h http.Handler = middleware.TokenAuth(middleware.Distribute(inbound)(handler))
						if native && provider == channel.ChannelTypeGemini {
							method := "generateContent"
							if stream {
								method = "streamGenerateContent?alt=sse"
							}
							r = geminiTestRequest(token.PlaintextKey(), "/v1beta/models/gpt-4o:"+method, `{"contents":[{"parts":[{"text":"hello"}]}]}`)
							h = geminiTestHandler()
						}
						w := httptest.NewRecorder()
						middleware.RequestLog(h).ServeHTTP(w, r)
						want := ""
						if outcome == "empty" {
							want = "empty_response"
						}
						if outcome == "filtered" {
							want = "content_filtered"
						}
						assertChannelPolicyLog(t, u.ID, want, w.Code)
					})
				}
			}
		}
	}
}

func assertChannelPolicyLog(t *testing.T, userID int64, reason string, status int) {
	t.Helper()
	logs, total, err := model.ListLogs(userID, 1, 10, "")
	if err != nil || total != 1 || status != http.StatusOK {
		t.Fatalf("settlement missing: status=%d logs=%+v error=%v", status, logs, err)
	}
	entry := logs[0]
	fee := common.QuotaMoney(entry.Quota, entry.QuotaRemainderNano)
	if entry.BillingExemption != reason || reason != "" && fee.Sign() != 0 || reason == "" && fee.Sign() <= 0 {
		t.Fatalf("wrong exemption: want=%s entry=%+v", reason, entry)
	}
	if replay, err := relay.RecomputeBilledNano(&entry); err != nil || replay != fee.String() {
		t.Fatalf("policy cannot replay: %s %v", replay, err)
	}
	var account model.MoneyAccount
	if err := model.DB.First(&account, "user_id = ?", userID).Error; err != nil || account.ReservedNano != "0" || account.SpentNano != fee.String() {
		t.Fatalf("reservation mismatch: %+v %v", account, err)
	}
}

func channelPolicyProviderWire(provider int, stream bool, outcome string) string {
	if provider == channel.ChannelTypeGemini {
		parts, finish := `[]`, "STOP"
		if outcome == "opaque" {
			parts = `[{"inlineData":{"mimeType":"image/png","data":"opaque"}}]`
		}
		wire := fmt.Sprintf(`{"candidates":[{"content":{"role":"model","parts":%s},"finishReason":%q}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5}}`, parts, finish)
		if outcome == "filtered" {
			wire = `{"promptFeedback":{"blockReason":"SAFETY"},"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5}}`
		}
		if stream {
			return "data: " + wire + "\n\n"
		}
		return wire
	}
	content, finish := `[]`, "end_turn"
	if outcome == "filtered" {
		finish = "refusal"
	}
	if outcome == "opaque" {
		content = `[{"type":"thinking","thinking":"reasoning","signature":"opaque"}]`
	}
	if !stream {
		return fmt.Sprintf(`{"id":"msg_policy","content":%s,"stop_reason":%q,"usage":{"input_tokens":10,"output_tokens":5}}`, content, finish)
	}
	wire := "data: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_policy\",\"usage\":{\"input_tokens\":10,\"output_tokens\":0}}}\n\n"
	if outcome == "opaque" {
		wire += "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"reasoning\"}}\n\n"
	}
	return wire + fmt.Sprintf("data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":%q},\"usage\":{\"output_tokens\":5}}\n\ndata: {\"type\":\"message_stop\"}\n\n", finish)
}

func TestChannelBillingImagePolicies(t *testing.T) {
	for _, tc := range []struct {
		name, wire      string
		stream, enabled bool
		want            string
	}{
		{"empty default", `{"data":[]}`, false, false, ""},
		{"empty opt in", `{"data":[]}`, false, true, "empty_response"},
		{"delivered opt in", `{"data":[{"b64_json":"QUJD"},{"b64_json":"QUJD"}]}`, false, true, ""},
		{"filtered stream", "data: {\"type\":\"error\",\"error\":{\"code\":\"content_policy_violation\",\"message\":\"blocked\"}}\n\n", true, true, "content_filtered"},
		{"partial default", "data: {\"type\":\"image_generation.completed\",\"output_index\":0,\"b64_json\":\"QUJD\"}\n\n", true, false, ""},
		{"partial opt in", "data: {\"type\":\"image_generation.completed\",\"output_index\":0,\"b64_json\":\"QUJD\"}\n\n", true, true, "interrupted"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newTestDB(t)
			if err := setting.UpdatePricing(setting.OptionKeyModelPrice, `{"gpt-image-1":0.04}`); err != nil {
				t.Fatal(err)
			}
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.stream {
					w.Header().Set("Content-Type", "text/event-stream")
				}
				io.WriteString(w, tc.wire)
			}))
			defer up.Close()
			ch := &model.Channel{Name: "image-policy", Type: channel.ChannelTypeOpenAI, Key: "fixture", BaseURL: up.URL, Models: "gpt-image-1", Group: "default", Status: common.ChannelStatusEnabled, Weight: 1, BillingPolicy: common.ChannelBillingPolicy{EmptyResponse: tc.enabled, ContentFiltered: tc.enabled, Interrupted: tc.enabled}}
			if err := model.InsertChannel(ch); err != nil {
				t.Fatal(err)
			}
			u := newUser(t, "image-policy", common.RoleUser, 10000000)
			token := mustToken(t, u.ID, 1000000)
			r := httptest.NewRequest("POST", "/v1/images/generations", strings.NewReader(fmt.Sprintf(`{"model":"gpt-image-1","prompt":"fixture","n":2,"stream":%t}`, tc.stream)))
			r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayImageGenerations)))).ServeHTTP(w, r)
			assertChannelPolicyLog(t, u.ID, tc.want, w.Code)
		})
	}
}
