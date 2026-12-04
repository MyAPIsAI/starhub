package relay

import (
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
