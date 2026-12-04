package dto

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestClaudeStructuredOutputRoundTrip(t *testing.T) {
	ir := &ChatRequest{ResponseFormat: json.RawMessage(`{"type":"json_schema","json_schema":{"name":"n","schema":{"type":"object","properties":{"n":{"type":"integer","enum":[9007199254740993]}},"additionalProperties":false,"required":["n"]}}}`)}
	body, err := BuildClaudeChatRequest(ir)
	if err != nil || !strings.Contains(string(body), `"output_config":{"format":{"schema":`) || !strings.Contains(string(body), "9007199254740993") {
		t.Fatalf("contract lost: %s %v", body, err)
	}
	back, err := ParseClaudeChatRequest(body)
	if err != nil || !strings.Contains(string(back.ResponseFormat), `"required":["n"]`) {
		t.Fatalf("inbound contract lost: %+v %v", back, err)
	}
}

func TestClaudeRejectsUnsupportedSchemaAndDamagedArguments(t *testing.T) {
	for _, schema := range []string{
		`{"type":"object"}`, `{"type":"object","additionalProperties":true}`,
		`{"type":"object","additionalProperties":false,"properties":{"n":{"type":"integer","maximum":8}}}`,
		`{"type":"array","items":{"type":"object"}}`, `{"type":"string","minLength":3}`,
		`{"type":"integer","anyOf":[{"const":2}]}`,
	} {
		_, err := claudeOutputConfig(json.RawMessage(`{"type":"json_schema","json_schema":{"schema":` + schema + `}}`))
		if !errors.Is(err, ErrUnsupportedConversion) {
			t.Fatalf("accepted %s: %v", schema, err)
		}
	}
	if _, err := claudeOutputConfig(json.RawMessage(`{"type":"json_object"}`)); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatal(err)
	}
	for _, args := range []string{"{", "3", "[]", "null"} {
		if _, err := BuildClaudeChatResponse(&ChatResponse{ToolCalls: []ToolCall{{Name: "lookup", Arguments: args}}}); err == nil {
			t.Fatal(args)
		}
	}
	body, err := BuildClaudeChatResponse(&ChatResponse{ToolCalls: []ToolCall{{Name: "lookup", Arguments: `{"id":9007199254740993}`}}})
	if err != nil || !strings.Contains(string(body), `"input":{"id":9007199254740993}`) {
		t.Fatalf("%s %v", body, err)
	}
}
