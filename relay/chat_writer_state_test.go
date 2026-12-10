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
	open := -1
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
			if open != -1 {
				t.Fatalf("overlapping block %d: %s", open, line)
			}
			open = event.Index
			if event.Index != next {
				t.Fatalf("expected %d: %s", next, line)
			}
			next++
		}
		if event.Type == "content_block_stop" {
			if open != event.Index {
				t.Fatal("closing wrong block")
			}
			open = -1
		}
	}
	if next != 3 {
		t.Fatalf("got %d blocks", next)
	}
	if open != -1 {
		t.Fatal("block left open")
	}
}

func TestClaudeReasoningTextAndToolBlocksStaySequential(t *testing.T) {
	w := httptest.NewRecorder()
	e := NewChatStreamEmitter(w, dto.InboundClaude, "m")
	for _, ev := range []*dto.ChatStreamEvent{
		{ReasoningDelta: "first"}, {ReasoningDelta: " second"}, {TextDelta: "answer"},
		{ToolCalls: []dto.ToolCallDelta{{Name: "lookup", Fragment: `{}`}}},
		{ReasoningDelta: "next thought"}, {TextDelta: "next answer"},
	} {
		if err := e.Emit(ev); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.Finish(nil, "tool_calls"); err != nil {
		t.Fatal(err)
	}
	next, open := 0, -1
	var kinds []string
	for _, line := range strings.Split(w.Body.String(), "\n") {
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var event struct {
			Type  string `json:"type"`
			Index int    `json:"index"`
			Block struct {
				Type string `json:"type"`
			} `json:"content_block"`
		}
		if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &event); err != nil {
			t.Fatal(err)
		}
		if event.Type == "content_block_start" {
			if open != -1 || event.Index != next {
				t.Fatalf("invalid block order: %s", line)
			}
			open, next = event.Index, next+1
			kinds = append(kinds, event.Block.Type)
		} else if event.Type == "content_block_stop" {
			if open != event.Index {
				t.Fatal("wrong block closed")
			}
			open = -1
		}
	}
	if open != -1 || strings.Join(kinds, ",") != "thinking,text,tool_use,thinking,text" {
		t.Fatalf("unexpected blocks: %v open=%d", kinds, open)
	}
}

func TestClaudeInterleavedCallsBecomeSequentialBlocks(t *testing.T) {
	w := httptest.NewRecorder()
	e := NewChatStreamEmitter(w, dto.InboundClaude, "m")
	for _, call := range []dto.ToolCallDelta{{Index: 0, Name: "foo", Fragment: `{"a":`}, {Index: 1, Name: "bar", Fragment: `{"b":`}, {Index: 0, Fragment: `1}`}, {Index: 1, Fragment: `2}`}} {
		_ = e.Emit(&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{call}})
	}
	if err := e.Finish(nil, "tool_calls"); err != nil {
		t.Fatal(err)
	}
	if strings.Count(w.Body.String(), `"type":"tool_use"`) != 2 {
		t.Fatal(w.Body.String())
	}
	firstStop := strings.Index(w.Body.String(), "event: content_block_stop")
	secondStart := strings.LastIndex(w.Body.String(), "event: content_block_start")
	if firstStop < 0 || firstStop > secondStart {
		t.Fatal("parallel tools overlapped on Claude wire")
	}
}
