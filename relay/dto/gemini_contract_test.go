package dto

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestGeminiConversionContracts(t *testing.T) {
	for _, extra := range []string{`,"safety_settings":[{"category":"HARM_CATEGORY_HARASSMENT"}]`, `,"cached_content":"cachedContents/abc"`, `,"generation_config":{"candidate_count":2}`} {
		body := []byte(`{"contents":[{"parts":[{"text":"x"}]}]` + extra + `}`)
		if _, err := ParseGeminiRequest(body); err != nil {
			t.Fatal(err)
		}
		if _, err := ParseGeminiChatRequest(body); !errors.Is(err, ErrUnsupportedConversion) {
			t.Fatalf("contract was lost: %s %v", body, err)
		}
	}
	ir, err := ParseGeminiChatRequest([]byte(`{"contents":[{"parts":[{"text":"x"}]}],"generationConfig":{"responseMimeType":"application/json","responseJsonSchema":{"type":"object","required":["n"],"properties":{"n":{"type":"integer"}}}}}`))
	if err != nil || !strings.Contains(string(ir.ResponseFormat), `"required":["n"]`) {
		t.Fatalf("JSON schema lost: %+v %v", ir, err)
	}
	for _, raw := range []string{`"wrong"`, `{"type":"unknown"}`, `{"type":"json_schema"}`, `{"type":"json_schema","json_schema":{"schema":[]}}`} {
		if _, err := BuildGeminiChatRequest(&ChatRequest{ResponseFormat: json.RawMessage(raw)}); !errors.Is(err, ErrUnsupportedConversion) {
			t.Fatalf("format silently dropped: %s %v", raw, err)
		}
	}
	seed, k := int64(2), int64(3)
	if _, err := BuildClaudeChatRequest(&ChatRequest{Seed: &seed}); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatal(err)
	}
	b, err := BuildClaudeChatRequest(&ChatRequest{TopK: &k})
	if err != nil || !strings.Contains(string(b), `"top_k":3`) {
		t.Fatalf("topK lost: %s %v", b, err)
	}
	if _, err := BuildBedrockChatRequest(&ChatRequest{TopK: &k}); !errors.Is(err, ErrUnsupportedConversion) {
		t.Fatal(err)
	}
}
