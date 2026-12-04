package controller

import (
	"encoding/json"
	"starhub/relay"
	"starhub/relay/dto"
	"testing"
)

func TestGeminiCandidateValidationAndFallback(t *testing.T) {
	for _, n := range []int64{-1, 0, 100000} {
		req := &dto.GeminiRequest{}
		req.GenerationConfig.CandidateCount = &n
		if relay.ValidateGeminiRequest(req) == nil {
			t.Fatalf("accepted candidateCount=%d", n)
		}
	}
	var response geminiAccounting
	if err := json.Unmarshal([]byte(`{"candidates":[{"content":{"parts":[{"text":"abcd"}]}},{"content":{"parts":[{"text":"abcdefghijkl"}]}}]}`), &response); err != nil {
		t.Fatal(err)
	}
	if n := geminiFallbackOutput(response); n != 4 {
		t.Fatalf("candidate output lost: %d", n)
	}
	if err := json.Unmarshal([]byte(`{"candidates":[{"finishReason":"STOP"},{"finishReason":""}]}`), &response); err != nil {
		t.Fatal(err)
	}
	if _, terminal := response.outcome(); terminal {
		t.Fatal("unfinished candidate accepted as success")
	}
}

func TestGeminiInterleavedCandidateCompletion(t *testing.T) {
	completion := geminiCandidateCompletion{expected: 2}
	for i, raw := range []string{`{"candidates":[{"index":0,"finishReason":"SAFETY"},{"index":1}]}`, `{"candidates":[{"index":1,"finishReason":"STOP"}]}`, `{"usageMetadata":{}}`} {
		var chunk geminiAccounting
		if err := json.Unmarshal([]byte(raw), &chunk); err != nil {
			t.Fatal(err)
		}
		status, terminal := completion.observe(chunk)
		if status != 2 || terminal != (i > 0) {
			t.Fatalf("completion evidence lost at %d: %d %v", i, status, terminal)
		}
	}
}
