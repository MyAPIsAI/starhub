package relay

import (
	"encoding/json"
	"net/http/httptest"
	"starhub/relay/dto"
	"strings"
	"testing"
)

func TestGeminiInterleavedToolArguments(t *testing.T) {
	w := httptest.NewRecorder()
	e := NewChatStreamEmitter(w, dto.InboundGemini, "m")
	for _, call := range []dto.ToolCallDelta{
		{Index: 0, ID: "a", Name: "foo", Fragment: `{"a":`},
		{Index: 1, ID: "b", Name: "bar", Fragment: `{"b":`},
		{Index: 0, Fragment: `1}`}, {Index: 1, Fragment: `2}`},
	} {
		if err := e.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{call}}); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.Finish(nil, "tool_calls"); err != nil {
		t.Fatal(err)
	}
	body := w.Body.String()
	if strings.Count(body, `"functionCall"`) != 2 || !strings.Contains(body, `"args":{"a":1},"id":"a","name":"foo"`) || !strings.Contains(body, `"args":{"b":2},"id":"b","name":"bar"`) {
		t.Fatal(body)
	}
}

func TestGeminiIncompleteArgumentsFail(t *testing.T) {
	for _, args := range []string{`{"x":`, `[]`, `null`} {
		w := httptest.NewRecorder()
		e := NewChatStreamEmitter(w, dto.InboundGemini, "m")
		_ = e.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Name: "foo", Fragment: args}}})
		if err := e.Finish(nil, "tool_calls"); err == nil {
			t.Fatalf("accepted %q", args)
		}
		if strings.Contains(w.Body.String(), "functionCall") {
			t.Fatal("invalid call escaped")
		}
	}
}

func TestClaudeTextToolTextBlockIndices(t *testing.T) {
	w := httptest.NewRecorder()
	e := NewChatStreamEmitter(w, dto.InboundClaude, "m")
	_ = e.Emit(&dto.ChatStreamEvent{TextDelta: "before"})
	_ = e.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Name: "foo", Fragment: `{}`}}})
	_ = e.Emit(&dto.ChatStreamEvent{TextDelta: "after"})
	_ = e.Finish(nil, "tool_calls")
	next := 0
	for _, line := range strings.Split(w.Body.String(), "\n") {
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var event struct {
			Type  string `json:"type"`
			Index int    `json:"index"`
		}
		_ = json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &event)
		if event.Type == "content_block_start" {
			if event.Index != next {
				t.Fatalf("expected %d: %s", next, line)
			}
			next++
		}
	}
	if next != 3 {
		t.Fatalf("got %d blocks", next)
	}
}
