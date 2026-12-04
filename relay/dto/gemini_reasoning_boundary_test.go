package dto

import "testing"

func TestGeminiReasoningBoundaries(t *testing.T) {
	for _, reasoning := range []int64{0, 3, 5, 8, -1} {
		u := &Usage{CompletionTokens: 5, CompletionTokensDetails: &CompletionTokensDetails{ReasoningTokens: reasoning}}
		m := GeminiUsageMetadata(u)
		visible := m["candidatesTokenCount"].(int64)
		thoughts, _ := m["thoughtsTokenCount"].(int64)
		if visible+thoughts != 5 || visible < 0 || thoughts < 0 {
			t.Fatalf("invalid totals: %+v", m)
		}
	}
}
