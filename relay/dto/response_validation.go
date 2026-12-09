package dto

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// ErrInvalidChatResponse identifies an invalid completed upstream response.
// A failed validation does not establish that executing the request again is safe.
var ErrInvalidChatResponse = errors.New("invalid upstream chat response")

func validateOpenAIResponseMessage(m *openAIWireMessage, finish string) error {
	invalid := func() error { return fmt.Errorf("%w: invalid response message", ErrInvalidChatResponse) }
	if m == nil || m.Role != "" && m.Role != "assistant" {
		return invalid()
	}
	for _, call := range m.ToolCalls {
		if call.Type != "" && call.Type != "function" || strings.TrimSpace(call.Function.Name) == "" {
			return invalid()
		}
	}
	hasOutput := len(m.ToolCalls) > 0 || m.Refusal != nil && *m.Refusal != "" || openAIReasoningRunes(m.ReasoningContent, m.Reasoning) > 0
	content := bytes.TrimSpace(m.Content)
	if len(content) > 0 && !bytes.Equal(content, []byte("null")) {
		var text string
		if err := json.Unmarshal(content, &text); err == nil {
			hasOutput = hasOutput || text != ""
		} else {
			var parts []struct {
				Type    string  `json:"type"`
				Text    *string `json:"text"`
				Refusal *string `json:"refusal"`
			}
			if err := json.Unmarshal(content, &parts); err != nil {
				return invalid()
			}
			for _, part := range parts {
				switch part.Type {
				case "text", "input_text", "output_text":
					if part.Text == nil {
						return invalid()
					}
					hasOutput = hasOutput || *part.Text != ""
				case "refusal":
					if part.Refusal == nil {
						return invalid()
					}
					hasOutput = hasOutput || *part.Refusal != ""
				default:
					return invalid()
				}
			}
		}
	}
	if finish == "tool_calls" && len(m.ToolCalls) == 0 {
		return invalid()
	}
	// Empty output is valid only when explicitly represented and terminated.
	if !hasOutput && !(len(content) > 0 && (finish == "stop" || finish == "length" || finish == "content_filter")) {
		return invalid()
	}
	return nil
}
