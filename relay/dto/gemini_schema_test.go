package dto

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestSchemaCaseConversion(t *testing.T) {
	gemini := `{"type":"OBJECT","properties":{"city":{"type":"STRING"},"days":{"type":"ARRAY","items":{"type":"INTEGER"}}},"required":["city"]}`
	lower, err := SchemaToJSONSchema([]byte(gemini))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(lower), `"type":"object"`) || !strings.Contains(string(lower), `"type":"string"`) ||
		!strings.Contains(string(lower), `"type":"integer"`) {
		t.Fatalf("lowercase conversion wrong: %s", lower)
	}
	roundTrip, err := SchemaFromJSONSchema(lower)
	if err != nil {
		t.Fatal(err)
	}
	var original, converted map[string]any
	if json.Unmarshal([]byte(gemini), &original) != nil || json.Unmarshal(roundTrip, &converted) != nil {
		t.Fatal("schema round trip is not JSON")
	}
	if string(mustJSON(original)) != string(mustJSON(converted)) {
		t.Fatalf("schema round trip changed semantics: %s vs %s", gemini, roundTrip)
	}
}

func TestGeminiResponseFormatToIR(t *testing.T) {
	object, err := GeminiResponseFormatToIR("application/json", nil)
	if err != nil || string(object) != `{"type":"json_object"}` {
		t.Fatalf("json_object mapping wrong: %s %v", object, err)
	}
	schema, err := GeminiResponseFormatToIR("application/json", json.RawMessage(`{"type":"OBJECT","properties":{"a":{"type":"STRING"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		Type       string `json:"type"`
		JSONSchema struct {
			Schema json.RawMessage `json:"schema"`
		} `json:"json_schema"`
	}
	if json.Unmarshal(schema, &decoded) != nil || decoded.Type != "json_schema" {
		t.Fatalf("json_schema mapping wrong: %s", schema)
	}
	if !strings.Contains(string(decoded.JSONSchema.Schema), `"type":"object"`) {
		t.Fatalf("schema not lowercased: %s", decoded.JSONSchema.Schema)
	}
	if _, err := GeminiResponseFormatToIR("text/plain", nil); err != nil {
		t.Fatalf("plain text must be a no-op: %v", err)
	}
	if _, err := GeminiResponseFormatToIR("text/x.enum", nil); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("unknown mime type must fail closed: %v", err)
	}
}

func TestGeminiInboundResponseFormatParsed(t *testing.T) {
	src := `{
		"contents": [{"role": "user", "parts": [{"text": "list cities"}]}],
		"generation_config": {
			"response_mime_type": "application/json",
			"response_schema": {"type": "OBJECT", "properties": {"city": {"type": "STRING"}}},
			"top_k": 3,
			"seed": 7
		}
	}`
	ir, err := ParseGeminiChatRequest([]byte(src))
	if err != nil {
		t.Fatalf("parse gemini: %v", err)
	}
	if ir.ResponseFormat == nil || !strings.Contains(string(ir.ResponseFormat), "json_schema") {
		t.Fatalf("response format lost: %s", ir.ResponseFormat)
	}
	if ir.TopK == nil || *ir.TopK != 3 || ir.Seed == nil || *ir.Seed != 7 {
		t.Fatalf("topK/seed lost: %+v %+v", ir.TopK, ir.Seed)
	}
	// The schema reaches the Gemini outbound in the native dialect.
	body, err := BuildGeminiChatRequest(ir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"responseMimeType":"application/json"`) ||
		!strings.Contains(string(body), `"type":"OBJECT"`) || !strings.Contains(string(body), `"topK":3`) ||
		!strings.Contains(string(body), `"seed":7`) {
		t.Fatalf("structured output lost on the gemini outbound: %s", body)
	}
	// The OpenAI outbound replays the response_format verbatim.
	if _, err := BuildOpenAIChatRequest(ir); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("OpenAI cannot preserve topK: %v", err)
	}
	ir.TopK = nil
	openAIBody, err := BuildOpenAIChatRequest(ir)
	if err != nil {
		t.Fatal(err)
	}
	var openAIOut struct {
		ResponseFormat *struct {
			Type string `json:"type"`
		} `json:"response_format"`
	}
	if json.Unmarshal(openAIBody, &openAIOut) != nil || openAIOut.ResponseFormat == nil || openAIOut.ResponseFormat.Type != "json_schema" {
		t.Fatalf("response format lost on the openai outbound: %s", openAIBody)
	}
	// Claude cannot preserve seed; Bedrock cannot preserve this response format.
	if _, err := BuildClaudeChatRequest(ir); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("claude seed must fail closed: %v", err)
	}
	ir.Seed = nil
	if _, err := BuildClaudeChatRequest(ir); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("Claude accepted an open object schema: %v", err)
	}
	if _, err := BuildBedrockChatRequest(ir); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("bedrock must fail closed: %v", err)
	}
}

func TestOpenAIResponseFormatParsedAndReplayed(t *testing.T) {
	ir, err := ParseOpenAIChatRequest([]byte(`{
		"model": "m",
		"messages": [{"role": "user", "content": "hi"}],
		"response_format": {"type": "json_object"},
		"seed": 42
	}`))
	if err != nil {
		t.Fatal(err)
	}
	if ir.ResponseFormat == nil {
		t.Fatalf("response format lost: %s", ir.ResponseFormat)
	}
	var decodedFormat struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(ir.ResponseFormat, &decodedFormat) != nil || decodedFormat.Type != "json_object" {
		t.Fatalf("response format wrong: %s", ir.ResponseFormat)
	}
	if ir.Seed == nil || *ir.Seed != 42 {
		t.Fatalf("seed lost: %+v", ir.Seed)
	}
	body, err := BuildGeminiChatRequest(ir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"responseMimeType":"application/json"`) {
		t.Fatalf("json_object lost on the gemini outbound: %s", body)
	}
	openAIBody, err := BuildOpenAIChatRequest(ir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(openAIBody), `"response_format":{"type":"json_object"}`) ||
		!strings.Contains(string(openAIBody), `"seed":42`) {
		t.Fatalf("openai replay lost: %s", openAIBody)
	}
}

func TestGeminiSafetySettingsFailClosed(t *testing.T) {
	src := `{"contents":[{"role":"user","parts":[{"text":"x"}]}],"safetySettings":[{"category":"HARM_CATEGORY_HARASSMENT","threshold":"BLOCK_NONE"}]}`
	if _, err := ParseGeminiChatRequest([]byte(src)); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatalf("safetySettings must fail closed: %v", err)
	}
}
