package dto

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestPortableToolPolicyAcrossProviders(t *testing.T) {
	ir := &ChatRequest{ToolChoice: json.RawMessage(`{"type":"tool","name":"foo"}`), Tools: []Tool{{Name: "foo"}}}
	for _, build := range []func(*ChatRequest) ([]byte, error){BuildOpenAIChatRequest, BuildGeminiChatRequest, BuildClaudeChatRequest, BuildBedrockChatRequest} {
		body, err := build(ir)
		if err != nil || !strings.Contains(string(body), "foo") {
			t.Fatalf("selected tool lost: %s %v", body, err)
		}
		ir.ToolChoice = json.RawMessage(`{"type":"auto","disable_parallel_tool_use":true}`)
		if _, err := build(ir); !errors.Is(err, ErrUnsupportedConversion) {
			t.Fatalf("policy silently dropped: %v", err)
		}
		ir.ToolChoice = json.RawMessage(`{"type":"tool","name":"foo"}`)
	}
}
