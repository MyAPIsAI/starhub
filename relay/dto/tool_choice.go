package dto

import (
	"bytes"
	"encoding/json"
)

// PortableToolChoice normalizes supported OpenAI and Claude selection controls.
func PortableToolChoice(raw json.RawMessage) (json.RawMessage, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return nil, nil
	}
	var mode string
	if json.Unmarshal(raw, &mode) == nil {
		switch mode {
		case "auto", "none", "required":
			return mustJSON(mode), nil
		default:
			return nil, ErrUnsupportedConversion
		}
	}
	var choice struct {
		Type     string `json:"type"`
		Name     string `json:"name"`
		Function struct {
			Name string `json:"name"`
		} `json:"function"`
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &choice) != nil || json.Unmarshal(raw, &fields) != nil {
		return nil, ErrUnsupportedConversion
	}
	for key := range fields {
		if key != "type" && key != "name" && key != "function" {
			return nil, ErrUnsupportedConversion
		}
	}
	switch choice.Type {
	case "auto", "none":
		return mustJSON(choice.Type), nil
	case "any":
		return json.RawMessage(`"required"`), nil
	case "tool":
		mode = choice.Name
	case "function":
		mode = choice.Function.Name
	default:
		return nil, ErrUnsupportedConversion
	}
	if mode == "" {
		return nil, ErrUnsupportedConversion
	}
	return mustJSON(map[string]any{"type": "function", "function": map[string]any{"name": mode}}), nil
}
