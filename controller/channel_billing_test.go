package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"strings"
	"testing"
)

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
