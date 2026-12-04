package dto

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestClaudeStructuredOutputRoundTrip(t *testing.T) {
	ir := &ChatRequest{ResponseFormat: json.RawMessage(`{"type":"json_schema","json_schema":{"name":"n","schema":{"type":"object","properties":{"n":{"type":"integer","maximum":9007199254740993}},"required":["n"]}}}`)}
	body, err := BuildClaudeChatRequest(ir)
	if err != nil || !strings.Contains(string(body), `"output_config":{"format":{"schema":`) || !strings.Contains(string(body), "9007199254740993") {
		t.Fatalf("contract lost: %s %v", body, err)
	}
	back, err := ParseClaudeChatRequest(body)
	if err != nil || !strings.Contains(string(back.ResponseFormat), `"required":["n"]`) {
		t.Fatalf("inbound contract lost: %+v %v", back, err)
	}
}
