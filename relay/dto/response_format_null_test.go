package dto

import (
	"encoding/json"
	"testing"
)

func TestAbsentResponseFormatConversion(t *testing.T) {
	for _, raw := range []string{"", "null", "  null  ", `{"type":"text"}`} {
		ir := &ChatRequest{ResponseFormat: json.RawMessage(raw)}
		if _, err := BuildClaudeChatRequest(ir); err != nil {
			t.Fatal(err)
		}
		if _, err := BuildBedrockChatRequest(ir); err != nil {
			t.Fatal(err)
		}
		if _, err := BuildGeminiChatRequest(ir); err != nil {
			t.Fatal(err)
		}
	}
}
