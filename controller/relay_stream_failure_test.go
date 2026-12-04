package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

func TestInterruptedChatStreamNotifiesAndSettlesOnce(t *testing.T) {
	for _, inbound := range []dto.InboundFormat{dto.InboundOpenAI, dto.InboundClaude} {
		for _, kind := range []int{channel.ChannelTypeOpenAI, channel.ChannelTypeClaude, channel.ChannelTypeGemini} {
			t.Run(fmt.Sprintf("%s/%d", inbound, kind), func(t *testing.T) {
				newTestDB(t)
				var calls atomic.Int32
				up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls.Add(1)
					w.Header().Set("Content-Type", "text/event-stream")
					if kind == channel.ChannelTypeClaude {
						fmt.Fprint(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"m\",\"usage\":{\"input_tokens\":10,\"output_tokens\":0}}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello\"}}\n\n")
					} else if kind == channel.ChannelTypeGemini {
						fmt.Fprint(w, "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Checking\"}]}}]}\n\n")
						fmt.Fprint(w, "data: {\"candidates\":[{\"content\":{\"parts\":[{\"functionCall\":{\"name\":\"lookup\",\"args\":{}}}]}}],\"usageMetadata\":{\"promptTokenCount\":10,\"candidatesTokenCount\":1}}\n\n")
					} else {
						fmt.Fprint(w, "data: {\"id\":\"m\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello\"}}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":1}}\n\n")
					}
					w.(http.Flusher).Flush()
				}))
				defer up.Close()
				responsesTestChannel(t, up.URL, kind)
				u := newUser(t, "stream-interrupted", common.RoleUser, 10000000)
				token := mustToken(t, u.ID, 1000000)
				path := "/v1/chat/completions"
				handler := http.HandlerFunc(RelayChat)
				if inbound == dto.InboundClaude {
					path = "/v1/messages"
					handler = RelayClaudeChat
				}
				r := httptest.NewRequest("POST", path, strings.NewReader(`{"model":"gpt-4o","stream":true,"max_tokens":20,"messages":[{"role":"user","content":"hello"}]}`))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				w := httptest.NewRecorder()
				middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(inbound)(handler))).ServeHTTP(w, r)
				wire := w.Body.String()
				marker := "upstream_response_incomplete"
				if inbound == dto.InboundClaude {
					marker = "event: error"
				}
				if w.Code != 200 || calls.Load() != 1 || strings.Count(wire, marker) != 1 || strings.Contains(wire, "[DONE]") || strings.Contains(wire, "event: message_stop") {
					t.Fatalf("invalid terminal response status=%d calls=%d wire=%s", w.Code, calls.Load(), wire)
				}
				logs, n, err := model.ListLogs(u.ID, 1, 10, "")
				if err != nil || n != 1 || logs[0].Status != 2 || logs[0].PromptTokens != 10 || common.QuotaMoney(logs[0].Quota, logs[0].QuotaRemainderNano).Sign() <= 0 {
					t.Fatalf("usage was lost or failure was accepted: %+v %v", logs, err)
				}
				var charges int64
				if err := model.DB.Model(&model.MoneyEntry{}).Where("user_id=? AND kind='consumption'", u.ID).Count(&charges).Error; err != nil || charges != 1 {
					t.Fatal(charges, err)
				}
			})
		}
	}
}

func TestStreamErrorNotificationUsesProtocolAndSkipsClosedResponses(t *testing.T) {
	for _, inbound := range []dto.InboundFormat{dto.InboundOpenAI, dto.InboundClaude, dto.InboundGemini} {
		for _, state := range []string{"interrupted", "complete", "cancelled", "write_failed", "provider_error", "json"} {
			t.Run(fmt.Sprintf("%s/%s", inbound, state), func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				w := httptest.NewRecorder()
				f := newRelayFlow(ctx, w, relayRequest{stream: true}, inbound, "chat")
				f.lastErr = io.ErrUnexpectedEOF
				f.w.Header().Set("Content-Type", "text/event-stream")
				if state == "json" {
					f.w.Header().Set("Content-Type", "application/json")
				}
				f.w.WriteHeader(200)
				if state == "complete" {
					f.sw.RecordResponseComplete()
				}
				if state == "cancelled" {
					cancel()
				}
				if state == "write_failed" {
					f.sw.writeError = errors.New("client gone")
				}
				if state == "provider_error" {
					f.sw.RecordResponseError()
				}
				f.finish()
				f.finish()
				wire := w.Body.String()
				if state != "interrupted" {
					if wire != "" {
						t.Fatal("appended to closed response", wire)
					}
					return
				}
				marker := "upstream_response_incomplete"
				if inbound == dto.InboundClaude {
					marker = "event: error"
				}
				if inbound == dto.InboundGemini {
					marker = "UNAVAILABLE"
				}
				if strings.Count(wire, marker) != 1 || strings.Contains(wire, "[DONE]") {
					t.Fatal(wire)
				}
			})
		}
	}
}
