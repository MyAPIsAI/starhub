package dto

import (
	"encoding/json"
	"testing"
)

func TestClaudeCacheTTLPartialReports(t *testing.T) {
	for _, tc := range []struct {
		name, update      string
		write, five, hour int64
		invalid           bool
	}{
		{"repeated total", `{"cache_creation_input_tokens":30}`, 30, 10, 20, false},
		{"increased total", `{"cache_creation_input_tokens":40}`, 40, 10, 20, false},
		{"output only", `{"output_tokens":5}`, 30, 10, 20, false},
		{"partial TTL", `{"cache_creation":{"ephemeral_5m_input_tokens":0}}`, 30, 0, 20, false},
		{"explicit zero", `{"cache_creation_input_tokens":0}`, 0, 0, 0, false},
		{"zero with empty details", `{"cache_creation_input_tokens":0,"cache_creation":{}}`, 0, 0, 0, false},
		{"zero with partial zero details", `{"cache_creation_input_tokens":0,"cache_creation":{"ephemeral_5m_input_tokens":0}}`, 0, 0, 0, false},
		{"contradictory zero", `{"cache_creation_input_tokens":0,"cache_creation":{"ephemeral_1h_input_tokens":1}}`, 30, 10, 20, true},
		{"decreased total", `{"cache_creation_input_tokens":29}`, 30, 10, 20, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var acc ClaudeUsageAccumulator
			merge := func(raw string) (*Usage, error) {
				var fields ClaudeUsageFields
				if err := json.Unmarshal([]byte(raw), &fields); err != nil {
					t.Fatal(err)
				}
				return acc.Merge(&fields)
			}
			first, err := merge(`{"input_tokens":10,"cache_creation_input_tokens":30,"cache_creation":{"ephemeral_5m_input_tokens":10,"ephemeral_1h_input_tokens":20}}`)
			if err != nil {
				t.Fatal(err)
			}
			_, err = merge(tc.update)
			if (err != nil) != tc.invalid {
				t.Fatalf("unexpected error: %v", err)
			}
			five, hour := acc.Snapshot().CacheWriteTTLTokens()
			if acc.Snapshot().CacheWriteTokens() != tc.write || five != tc.five || hour != tc.hour {
				t.Fatalf("classification: %+v", acc.Snapshot())
			}
			five, hour = first.CacheWriteTTLTokens()
			if five != 10 || hour != 20 {
				t.Fatal("prior snapshot mutated")
			}
		})
	}
}
