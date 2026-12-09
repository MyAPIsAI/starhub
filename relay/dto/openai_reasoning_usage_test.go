package dto

import (
	"fmt"
	"testing"
)

func TestOpenAIReasoningFallbackUsage(t *testing.T) {
	for _, field := range []string{"reasoning_content", "reasoning"} {
		t.Run(field, func(t *testing.T) {
			counts := OpenAIChoiceUsage{}
			for _, payload := range []string{
				fmt.Sprintf(`{"choices":[{"index":0,"delta":{%q:"\u63a8\u7406abc"}},{"index":1,"delta":{%q:"12345"}}]}`, field, field),
				`{"choices":[{"index":0,"delta":{"content":"xyz"}}]}`,
			} {
				if _, err := counts.ParseStreamEvent([]byte(payload)); err != nil {
					t.Fatal(err)
				}
			}
			usage := counts.WithFallback(nil)
			if usage == nil || usage.UsageSource != "estimated" || usage.CompletionTokens != 4 {
				t.Fatalf("reasoning fragments missing from per-choice totals: %+v", usage)
			}
			upstream := &Usage{UsageSource: "upstream", PromptTokens: 10, CompletionTokens: 20, CompletionTokensDetails: &CompletionTokensDetails{ReasoningTokens: 18}}
			if counts.WithFallback(upstream) != upstream || upstream.CompletionTokens != 20 {
				t.Fatal("reasoning was added to authoritative upstream usage")
			}

			counts = OpenAIChoiceUsage{}
			body := fmt.Sprintf(`{"choices":[{"message":{%q:"12345","content":"xyz"},"finish_reason":"length"},{"message":{%q:"12345"},"finish_reason":"length"}]}`, field, field)
			response, err := counts.ParseResponse([]byte(body))
			if err != nil {
				t.Fatal(err)
			}
			if usage = counts.WithFallback(response.Usage); usage == nil || usage.CompletionTokens != 4 {
				t.Fatalf("nonstream reasoning missing: %+v", usage)
			}
		})
	}
}
