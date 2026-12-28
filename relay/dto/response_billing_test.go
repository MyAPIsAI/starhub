package dto

import (
	"encoding/json"
	"starhub/common"
	"testing"
)

func TestResponsesBillingFactsPreserveToolAndOpaqueOutputs(t *testing.T) {
	for _, tc := range []struct {
		name, output string
		hasOutput    bool
	}{
		{"empty", `[]`, false},
		{"empty message", `[{"type":"message","content":[{"type":"output_text","text":"  "}]}]`, false},
		{"tool", `[{"type":"function_call","name":"lookup","arguments":"{}"}]`, true},
		{"reasoning", `[{"type":"reasoning","summary":[{"text":"thinking"}]}]`, true},
		{"encrypted compaction", `[{"type":"compaction","encrypted_content":"opaque"}]`, true},
		{"unknown output", `[{"type":"future_media"}]`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			facts := ResponsesBillingFacts(json.RawMessage(tc.output), "completed", "", "", "", true)
			if facts.HasOutput != tc.hasOutput || !facts.Complete || facts.Interrupted {
				t.Fatal(facts)
			}
		})
	}
	var usage Usage
	if err := json.Unmarshal([]byte(`{"prompt_tokens":10,"response_facts":{"observed":true,"filtered":true}}`), &usage); err != nil || usage.ResponseFacts != nil {
		t.Fatal("upstream injected internal policy facts", usage, err)
	}
	if got := ResponsesBillingFacts(nil, "incomplete", "max_output_tokens", "", "hello", true); (common.ChannelBillingPolicy{Interrupted: true, EmptyResponse: true}).Exemption(got) != "" {
		t.Fatal("normal output limit was treated as an interruption", got)
	}
	if got := ResponsesBillingFacts(nil, "cancelled", "", "", "partial", true); (common.ChannelBillingPolicy{Interrupted: true}).Exemption(got) != "interrupted" {
		t.Fatal("provider cancellation was not classified", got)
	}
}

func TestChatBillingOutputIncludesAllChoicesAndNonTextPayloads(t *testing.T) {
	for _, body := range []string{
		`{"choices":[{"message":{"content":""},"finish_reason":"stop"},{"message":{"content":"answer"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}`,
		`{"choices":[{"message":{"content":"","audio":{"data":"opaque"}},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}`,
	} {
		result, err := ParseOpenAIChatResponse([]byte(body))
		if err != nil || !result.BillingOutput {
			t.Fatalf("real output classified as empty: %+v %v", result, err)
		}
	}
	event, err := ParseOpenAIStreamEvent([]byte(`{"choices":[{"index":0,"delta":{}},{"index":1,"delta":{"content":"answer"}}]}`))
	if err != nil || !event.BillingOutput {
		t.Fatal(event, err)
	}
	var gemini GeminiResult
	if err := json.Unmarshal([]byte(`{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"opaque"}}]}}]}`), &gemini); err != nil || !GeminiResponseHasOutput(gemini) {
		t.Fatal("inline media was classified as empty", err)
	}
	converted, err := ParseGeminiChatResponse([]byte(`{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"opaque"}}]},"finishReason":"STOP"}]}`))
	if err != nil || !converted.BillingOutput {
		t.Fatal("converted Gemini media was classified as empty", converted, err)
	}
	claude, err := ParseClaudeChatResponse([]byte(`{"content":[{"type":"thinking","thinking":"reasoning","signature":"opaque"}],"stop_reason":"end_turn"}`))
	if err != nil || !claude.BillingOutput {
		t.Fatal("Claude reasoning was classified as empty", claude, err)
	}
	claudeEvent, err := ParseClaudeStreamEvent([]byte(`{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"reasoning"}}`))
	if err != nil || !claudeEvent.BillingOutput {
		t.Fatal("Claude streamed reasoning was classified as empty", claudeEvent, err)
	}
}
