package relay

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/relay/dto"
)

func TestOpenAIStreamEmitterToolCalls(t *testing.T) {
	rec := httptest.NewRecorder()
	emitter := NewChatStreamEmitter(rec, dto.InboundOpenAI, "gpt-4o")
	if err := emitter.Emit(&dto.ChatStreamEvent{TextDelta: "let me check"}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 0, ID: "call_1", Name: "lookup", Fragment: `{"q":`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 0, Fragment: `"cat"}`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Finish(&Usage{PromptTokens: 3, CompletionTokens: 2}, "tool_calls"); err != nil {
		t.Fatal(err)
	}
	body := rec.Body.String()
	for _, want := range []string{
		`"role":"assistant"`,
		`"tool_calls":[{"function":{"arguments":"{\"q\":","name":"lookup"},"id":"call_1","index":0,"type":"function"}]`,
		`"tool_calls":[{"function":{"arguments":"\"cat\"}"},"index":0}]`,
		`"finish_reason":"tool_calls"`,
		"data: [DONE]",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("openai tool stream missing %s: %s", want, body)
		}
	}
}

func TestGeminiStreamEmitterToolCalls(t *testing.T) {
	rec := httptest.NewRecorder()
	emitter := NewChatStreamEmitter(rec, dto.InboundGemini, "gemini-2.5-flash")
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 0, ID: "call_1", Name: "lookup", Fragment: `{"q":`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 0, Fragment: `"cat"}`},
	}}); err != nil {
		t.Fatal(err)
	}
	// Calls remain buffered until their arguments are complete.
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 1, Name: "weather", Fragment: `{"city":"Paris"}`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Finish(&Usage{PromptTokens: 3, CompletionTokens: 2}, "tool_calls"); err != nil {
		t.Fatal(err)
	}
	body := rec.Body.String()
	if !strings.Contains(body, `"functionCall":{"args":{"q":"cat"},"id":"call_1","name":"lookup"}`) {
		t.Fatalf("first call not flushed complete: %s", body)
	}
	if !strings.Contains(body, `"functionCall":{"args":{"city":"Paris"},"name":"weather"}`) {
		t.Fatalf("second call missing: %s", body)
	}
	if !strings.Contains(body, `"finishReason":"STOP"`) || strings.Contains(body, "[DONE]") {
		t.Fatalf("terminal frame wrong: %s", body)
	}
}

func TestClaudeStreamEmitterToolCalls(t *testing.T) {
	rec := httptest.NewRecorder()
	emitter := NewChatStreamEmitter(rec, dto.InboundClaude, "claude-3")
	if err := emitter.Emit(&dto.ChatStreamEvent{TextDelta: "checking"}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 0, ID: "toolu_1", Name: "lookup", Fragment: `{"q":`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{
		{Index: 0, Fragment: `"cat"}`},
	}}); err != nil {
		t.Fatal(err)
	}
	if err := emitter.Finish(&Usage{PromptTokens: 3, CompletionTokens: 2}, "tool_calls"); err != nil {
		t.Fatal(err)
	}
	body := rec.Body.String()
	for _, want := range []string{
		"event: message_start",
		`"type":"content_block_start"`,
		`"type":"text"`,
		`"type":"tool_use"`,
		`"id":"toolu_1"`,
		`"name":"lookup"`,
		`"partial_json":"{\"q\":"`,
		`"partial_json":"\"cat\"}"`,
		`"stop_reason":"tool_use"`,
		"event: message_stop",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("claude tool stream missing %s: %s", want, body)
		}
	}
	// Ordering: the text block closes before the tool_use block opens, and
	// every block closes before the message_delta stop reason.
	textStop := strings.Index(body, `"type":"content_block_stop","index":0`)
	if textStop == -1 {
		textStop = strings.Index(body, `"index":0,"type":"content_block_stop"`)
	}
	toolStart := strings.Index(body, `"type":"tool_use"`)
	toolStop := strings.LastIndex(body, `"type":"content_block_stop"`)
	stopReason := strings.Index(body, `"stop_reason"`)
	if textStop == -1 || toolStart == -1 || toolStop == -1 || stopReason == -1 ||
		!(textStop < toolStart && toolStart < toolStop && toolStop < stopReason) {
		t.Fatalf("claude block ordering wrong (textStop=%d toolStart=%d toolStop=%d stop=%d): %s",
			textStop, toolStart, toolStop, stopReason, body)
	}
}

func TestSignedParallelToolRoundTrip(t *testing.T) {
	payload := []byte(`{"candidates":[{"content":{"parts":[{"functionCall":{"id":"a","name":"one","args":{}},"thoughtSignature":"opaque+/="},{"functionCall":{"id":"b","name":"two","args":{}}}]},"finishReason":"STOP"}]}`)
	response, err := dto.ParseGeminiChatResponse(payload)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	if err := WriteChatResponse(rec, dto.InboundOpenAI, response); err != nil {
		t.Fatal(err)
	}
	var wire struct {
		Choices []struct {
			Message json.RawMessage `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &wire); err != nil || len(wire.Choices) != 1 {
		t.Fatalf("%s %v", rec.Body, err)
	}
	request := `{"model":"gemini-3-pro","messages":[{"role":"user","content":"check"},` + string(wire.Choices[0].Message) + `,{"role":"tool","tool_call_id":"b","content":"ok"},{"role":"tool","tool_call_id":"a","content":"ok"}]}`
	ir, err := dto.ParseOpenAIChatRequest([]byte(request))
	if err != nil || !dto.CanReplayGeminiTools(ir, dto.InboundOpenAI) || dto.CanReplayGeminiTools(ir, dto.InboundClaude) {
		t.Fatalf("route %v", err)
	}
	body, err := dto.BuildGeminiChatRequest(ir)
	var out struct {
		Contents []struct {
			Parts []struct {
				Signature string              `json:"thoughtSignature"`
				Call      struct{ ID string } `json:"functionCall"`
				Response  struct{ ID string } `json:"functionResponse"`
			} `json:"parts"`
		} `json:"contents"`
	}
	if err != nil || json.Unmarshal(body, &out) != nil || len(out.Contents) != 3 || len(out.Contents[1].Parts) != 2 || len(out.Contents[2].Parts) != 2 {
		t.Fatalf("history %s %v", body, err)
	}
	parts := out.Contents[1].Parts
	if parts[0].Signature != "opaque+/=" || parts[1].Signature != "" || parts[0].Call.ID != "a" || parts[1].Call.ID != "b" || out.Contents[2].Parts[1].Response.ID != "b" {
		t.Fatal(string(body))
	}
	ir.Messages[1].ToolCalls[0].ThoughtSignature = ""
	if dto.CanReplayGeminiTools(ir, dto.InboundOpenAI) {
		t.Fatal("missing current-turn signature allowed")
	}
	event, err := dto.ParseGeminiStreamPayload(payload)
	if err != nil {
		t.Fatal(err)
	}
	for _, format := range []dto.InboundFormat{dto.InboundOpenAI, dto.InboundGemini} {
		rec := httptest.NewRecorder()
		e := NewChatStreamEmitter(rec, format, "public")
		if err := e.Emit(event); err != nil {
			t.Fatal(err)
		}
		if err := e.Finish(nil, "tool_calls"); err != nil {
			t.Fatal(err)
		}
		if strings.Count(rec.Body.String(), "opaque+/=") != 1 {
			t.Fatal(rec.Body)
		}
	}
}

func BenchmarkFragmentedToolArguments(b *testing.B) {
	for _, format := range []dto.InboundFormat{dto.InboundGemini, dto.InboundClaude} {
		for _, count := range []int{128, 1024} {
			b.Run(fmt.Sprintf("%s/%d", format, count), func(b *testing.B) {
				fragment := &dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Fragment: strings.Repeat("a", 32)}}}
				b.ReportAllocs()
				for b.Loop() {
					emitter := NewChatStreamEmitter(httptest.NewRecorder(), format, "model")
					_ = emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Name: "tool", Fragment: `{"arg":"`}}})
					for range count {
						_ = emitter.Emit(fragment)
					}
					_ = emitter.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Fragment: `"}`}}})
					if err := emitter.Finish(nil, "tool_calls"); err != nil {
						b.Fatal(err)
					}
				}
			})
		}
	}
}
