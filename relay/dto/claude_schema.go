package dto

import (
	"bytes"
	"encoding/json"
	"slices"
)

// Inspect the schema once. The original JSON, including numeric literals,
// is retained for the provider if all nested constraints are portable.
func claudeSchemaSupported(raw json.RawMessage) bool {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var schema any
	return decoder.Decode(&schema) == nil && claudeSchemaNode(schema)
}

func claudeSchemaNode(value any) bool {
	node, ok := value.(map[string]any)
	if !ok {
		return false
	}
	typ, _ := node["type"].(string)
	_, union := node["anyOf"]
	_, enum := node["enum"]
	_, constant := node["const"]
	if typ == "" && !union && !enum && !constant {
		return false
	}
	if typ == "object" && node["additionalProperties"] != false {
		return false
	}
	props, _ := node["properties"].(map[string]any)
	for key, v := range node {
		if union && key != "anyOf" && key != "title" && key != "description" {
			return false
		}
		switch key {
		case "type":
			if !slices.Contains([]string{"object", "array", "string", "integer", "number", "boolean", "null"}, typ) {
				return false
			}
		case "default":
		case "description", "title":
			if _, ok := v.(string); !ok {
				return false
			}
		case "additionalProperties":
			if typ != "object" || v != false {
				return false
			}
		case "properties":
			if typ != "object" || props == nil {
				return false
			}
			for _, sub := range props {
				if !claudeSchemaNode(sub) {
					return false
				}
			}
		case "required":
			names, ok := v.([]any)
			if typ != "object" || !ok {
				return false
			}
			seen := map[string]bool{}
			for _, rawName := range names {
				name, ok := rawName.(string)
				if !ok || props[name] == nil || seen[name] {
					return false
				}
				seen[name] = true
			}
		case "items":
			if typ != "array" || !claudeSchemaNode(v) {
				return false
			}
		case "minItems":
			n, ok := v.(json.Number)
			if typ != "array" || !ok || n != "0" && n != "1" {
				return false
			}
		case "format":
			format, _ := v.(string)
			if typ != "string" || !slices.Contains([]string{"date-time", "time", "date", "duration", "email", "hostname", "uri", "ipv4", "ipv6", "uuid"}, format) {
				return false
			}
		case "const":
			if !claudeScalar(v) {
				return false
			}
		case "enum", "anyOf":
			alternatives, ok := v.([]any)
			if !ok || len(alternatives) == 0 {
				return false
			}
			for _, alternative := range alternatives {
				if key == "enum" && !claudeScalar(alternative) || key == "anyOf" && !claudeSchemaNode(alternative) {
					return false
				}
			}
		default:
			return false
		}
	}
	return true
}

func claudeScalar(v any) bool {
	switch v.(type) {
	case nil, bool, string, json.Number:
		return true
	}
	return false
}
