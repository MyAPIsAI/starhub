package dto

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestGeminiSchemaSemanticConversion(t *testing.T) {
	raw := `{"type":"OBJECT","properties":{"n":{"type":"INTEGER","maximum":9007199254740993,"nullable":true},"choice":{"anyOf":[{"type":"STRING"},{"type":"INTEGER"}]}},"enum":[{"type":"STRING"}]}`
	b, err := SchemaToJSONSchema([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`9007199254740993`, `"type":["integer","null"]`, `"anyOf":[{"type":"string"},{"type":"integer"}]`, `"enum":[{"type":"STRING"}]`} {
		if !strings.Contains(string(b), want) {
			t.Fatalf("lost %s: %s", want, b)
		}
	}
	back, err := SchemaFromJSONSchema(b)
	if err != nil || !strings.Contains(string(back), `"nullable":true`) {
		t.Fatalf("nullable round trip: %s %v", back, err)
	}
	if _, err := SchemaFromJSONSchema(json.RawMessage(`{"oneOf":[{"type":"string"},{"type":"integer"}]}`)); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("unsupported union accepted: %v", err)
	}
}
