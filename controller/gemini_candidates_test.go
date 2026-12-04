package controller

import (
	"encoding/json"
	"testing"

	"starhub/relay"
	"starhub/relay/dto"
)

func TestGeminiCandidateValidationAndFallback(t *testing.T) {
	for _, n := range []int64{-1, 0, 100000} {
		req := &dto.GeminiRequest{}
		req.GenerationConfig.CandidateCount = &n
		if relay.ValidateGeminiRequest(req) == nil {
			t.Fatalf("accepted candidateCount=%d", n)
		}
	}
	var response dto.GeminiResult
	if err := json.Unmarshal([]byte(`{"candidates":[{"content":{"parts":[{"text":"abcd"}]}},{"content":{"parts":[{"text":"abcdefghijkl"}]}}]}`), &response); err != nil {
		t.Fatal(err)
	}
	if n := geminiFallbackOutput(response); n != 4 {
		t.Fatalf("candidate output lost: %d", n)
	}
	if err := json.Unmarshal([]byte(`{"candidates":[{"finishReason":"STOP"},{"finishReason":""}]}`), &response); err != nil {
		t.Fatal(err)
	}
	state := dto.GeminiCompletion{Expected: 2}
	if err := state.Observe(response); err == nil && state.Complete() {
		t.Fatal("unfinished candidate accepted as success")
	}
}

func TestGeminiInterleavedCandidateCompletion(t *testing.T) {
	completion := dto.GeminiCompletion{Expected: 2}
	for i, raw := range []string{`{"candidates":[{"index":0,"finishReason":"SAFETY"},{"index":1}]}`, `{"candidates":[{"index":1,"finishReason":"STOP"}]}`, `{"usageMetadata":{}}`} {
		var chunk dto.GeminiResult
		if err := json.Unmarshal([]byte(raw), &chunk); err != nil {
			t.Fatal(err)
		}
		err := completion.Observe(chunk)
		if err != nil || !completion.Blocked || completion.Complete() != (i > 0) {
			t.Fatalf("completion evidence lost at %d: %+v %v", i, completion, err)
		}
	}
}
