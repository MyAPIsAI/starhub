package dto

import (
	"strings"
	"testing"
)

func TestConvertedToolArgumentsKeepExactNumbers(t *testing.T) {
	ir := &ChatRequest{Messages: []ChatMessage{{Role: "assistant", ToolCalls: []ToolCall{{ID: "id", Name: "foo", Arguments: `{"n":9007199254740993}`}}}}}
	for _, build := range []func(*ChatRequest) ([]byte, error){BuildGeminiChatRequest, BuildClaudeChatRequest, BuildBedrockChatRequest} {
		body, err := build(ir)
		if err != nil || !strings.Contains(string(body), "9007199254740993") {
			t.Fatalf("tool value changed: %s %v", body, err)
		}
	}
}
