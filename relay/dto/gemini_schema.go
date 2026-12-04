package dto

import (
	"encoding/json"
	"strings"
)

// Gemini response schemas are protobuf-JSON: the type enum is spelled in
// UPPERCASE (OBJECT, STRING, ...) while the OpenAI JSON Schema dialect is
// lowercase. These two helpers convert between the dialects in both
// directions, recursively over properties/items.

var geminiSchemaTypeCase = map[string]string{
	"object":  "OBJECT",
	"string":  "STRING",
	"number":  "NUMBER",
	"integer": "INTEGER",
	"boolean": "BOOLEAN",
	"array":   "ARRAY",
}

// convertSchemaCase walks a schema object and rewrites every "type" value
// between the two dialects (lowerToGemini: lowercase -> UPPERCASE).
func convertSchemaCase(raw []byte, lowerToGemini bool) ([]byte, error) {
	var node any
	if err := json.Unmarshal(raw, &node); err != nil {
		return nil, err
	}
	converted, err := convertSchemaNode(node, lowerToGemini)
	if err != nil {
		return nil, err
	}
	return json.Marshal(converted)
}

func convertSchemaNode(node any, lowerToGemini bool) (any, error) {
	switch typed := node.(type) {
	case map[string]any:
		out := make(map[string]any, len(typed))
		for key, value := range typed {
			if key == "type" {
				if text, ok := value.(string); ok {
					out[key] = convertSchemaTypeCase(text, lowerToGemini)
					continue
				}
			}
			if key == "properties" {
				// A properties object maps every name onto a schema node.
				if props, ok := value.(map[string]any); ok {
					converted := make(map[string]any, len(props))
					for name, sub := range props {
						node, err := convertSchemaNode(sub, lowerToGemini)
						if err != nil {
							return nil, err
						}
						converted[name] = node
					}
					out[key] = converted
					continue
				}
			}
			if key == "items" {
				converted, err := convertSchemaNode(value, lowerToGemini)
				if err != nil {
					return nil, err
				}
				out[key] = converted
				continue
			}
			out[key] = value
		}
		return out, nil
	case []any:
		out := make([]any, 0, len(typed))
		for _, item := range typed {
			converted, err := convertSchemaNode(item, lowerToGemini)
			if err != nil {
				return nil, err
			}
			out = append(out, converted)
		}
		return out, nil
	default:
		return node, nil
	}
}

func convertSchemaTypeCase(value string, lowerToGemini bool) string {
	if lowerToGemini {
		if upper, ok := geminiSchemaTypeCase[strings.ToLower(value)]; ok {
			return upper
		}
		return value
	}
	if lower, ok := geminiSchemaTypeCase[strings.ToLower(value)]; ok {
		// The map is lowercase -> UPPERCASE; invert it for the gemini -> IR
		// direction.
		return strings.ToLower(lower)
	}
	return strings.ToLower(value)
}

// SchemaToJSONSchema converts a Gemini responseSchema into the lowercase
// JSON Schema dialect (the properties/items graph converts recursively).
func SchemaToJSONSchema(raw []byte) ([]byte, error) {
	return convertSchemaCase(raw, false)
}

// SchemaFromJSONSchema converts a lowercase JSON Schema into the Gemini
// protobuf-JSON dialect.
func SchemaFromJSONSchema(raw []byte) ([]byte, error) {
	return convertSchemaCase(raw, true)
}

// GeminiResponseFormatToIR maps a native structured-output contract onto
// the IR response format (the OpenAI wire shape). Plain-text mime types map
// to no contract; a contract another protocol cannot express fails closed.
func GeminiResponseFormatToIR(mimeType string, schema json.RawMessage) (json.RawMessage, error) {
	switch strings.TrimSpace(strings.ToLower(mimeType)) {
	case "", "text/plain":
		return nil, nil
	case "application/json":
		if len(schema) > 0 && string(schema) != "null" {
			converted, err := SchemaToJSONSchema(schema)
			if err != nil {
				return nil, err
			}
			return mustJSON(map[string]any{
				"type":         "json_schema",
				"json_schema":  map[string]any{"name": "response", "schema": json.RawMessage(converted)},
			}), nil
		}
		return json.RawMessage(`{"type":"json_object"}`), nil
	default:
		return nil, ErrUnsupportedConversion
	}
}

// IRResponseFormatToGemini maps the IR response format back onto the native
// generationConfig fields.
func IRResponseFormatToGemini(responseFormat json.RawMessage) (mimeType string, schema json.RawMessage, ok bool, err error) {
	if !HasResponseFormat(responseFormat) {
		return "", nil, false, nil
	}
	var format struct {
		Type        string `json:"type"`
		JSONSchema  *struct {
			Schema json.RawMessage `json:"schema"`
		} `json:"json_schema"`
	}
	if err := json.Unmarshal(responseFormat, &format); err != nil {
		return "", nil, false, err
	}
	switch format.Type {
	case "json_object":
		return "application/json", nil, true, nil
	case "json_schema":
		if format.JSONSchema == nil || len(format.JSONSchema.Schema) == 0 {
			return "application/json", nil, true, nil
		}
		converted, err := SchemaFromJSONSchema(format.JSONSchema.Schema)
		if err != nil {
			return "", nil, false, err
		}
		return "application/json", converted, true, nil
	}
	return "", nil, false, nil
}
