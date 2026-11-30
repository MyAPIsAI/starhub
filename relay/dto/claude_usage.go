package dto

import (
	"fmt"
	"math"
)

// Claude input_tokens excludes cache reads and writes. Stream deltas contain
// cumulative counters and may omit unchanged fields, including valid zeroes.
type ClaudeCacheCreation struct {
	FiveMinutes *int64 `json:"ephemeral_5m_input_tokens"`
	OneHour     *int64 `json:"ephemeral_1h_input_tokens"`
}

type ClaudeUsageFields struct {
	CacheCreation            *ClaudeCacheCreation `json:"cache_creation,omitempty"`
	InputTokens              *int64               `json:"input_tokens"`
	OutputTokens             *int64               `json:"output_tokens"`
	CacheReadInputTokens     *int64               `json:"cache_read_input_tokens"`
	CacheCreationInputTokens *int64               `json:"cache_creation_input_tokens"`
}

func (fields *ClaudeUsageFields) normalized() (*Usage, error) {
	if fields == nil {
		return nil, nil
	}
	if fields.InputTokens == nil && fields.OutputTokens == nil && fields.CacheReadInputTokens == nil && fields.CacheCreationInputTokens == nil && fields.CacheCreation == nil {
		return nil, nil
	}
	value := func(field *int64) int64 {
		if field == nil {
			return 0
		}
		return *field
	}
	input, output, read, write := value(fields.InputTokens), value(fields.OutputTokens), value(fields.CacheReadInputTokens), value(fields.CacheCreationInputTokens)
	five, hour := int64(0), int64(0)
	if fields.CacheCreation != nil {
		five, hour = value(fields.CacheCreation.FiveMinutes), value(fields.CacheCreation.OneHour)
		if five < 0 || hour < 0 || hour > math.MaxInt64-five {
			return nil, fmt.Errorf("invalid Claude cache TTL totals")
		}
		if fields.CacheCreationInputTokens == nil {
			write = five + hour
		}
		if five+hour > write {
			return nil, fmt.Errorf("Claude cache TTL totals exceed cache creation total")
		}
	}
	if input < 0 || output < 0 || read < 0 || write < 0 || read > math.MaxInt64-input || write > math.MaxInt64-input-read {
		return nil, fmt.Errorf("invalid Claude input token totals")
	}
	prompt := input + read + write
	if output > math.MaxInt64-prompt {
		return nil, fmt.Errorf("invalid Claude total token count")
	}
	usage := &Usage{UsageSource: "upstream_adapted", PromptTokens: prompt, CompletionTokens: output}
	if fields.CacheReadInputTokens != nil || fields.CacheCreationInputTokens != nil || fields.CacheCreation != nil {
		usage.PromptTokensDetails = &PromptTokensDetails{CachedTokens: read, CacheWriteTokens: write, CacheWrite5mTokens: five, CacheWrite1hTokens: hour}
	}
	return usage, nil
}

// ClaudeUsageAccumulator merges by field presence, never by addition or >0.
// Returned snapshots own their detail objects and failed updates are atomic.
type ClaudeUsageAccumulator struct{ fields ClaudeUsageFields }

func (acc *ClaudeUsageAccumulator) Merge(update *ClaudeUsageFields) (*Usage, error) {
	if update == nil {
		return acc.Snapshot(), nil
	}
	next := acc.fields
	assign := func(target **int64, source *int64) {
		if source != nil {
			value := *source
			*target = &value
		}
	}
	assign(&next.InputTokens, update.InputTokens)
	assign(&next.OutputTokens, update.OutputTokens)
	assign(&next.CacheReadInputTokens, update.CacheReadInputTokens)
	assign(&next.CacheCreationInputTokens, update.CacheCreationInputTokens)
	// An explicit zero total determines both subsets. Omitted TTL fields in
	// other cumulative reports retain the previously confirmed classification.
	if update.CacheCreationInputTokens != nil && *update.CacheCreationInputTokens == 0 && update.CacheCreation == nil {
		next.CacheCreation = nil
	}
	if update.CacheCreation != nil {
		detail := ClaudeCacheCreation{}
		if next.CacheCreation != nil {
			detail = *next.CacheCreation
		}
		assign(&detail.FiveMinutes, update.CacheCreation.FiveMinutes)
		assign(&detail.OneHour, update.CacheCreation.OneHour)
		next.CacheCreation = &detail
	}
	snapshot, err := next.normalized()
	if err != nil {
		return nil, err
	}
	acc.fields = next
	return snapshot, nil
}

func (acc *ClaudeUsageAccumulator) Snapshot() *Usage {
	usage, _ := acc.fields.normalized()
	return usage
}

type ClaudeUsageResponse struct {
	CacheCreation            *ClaudeCacheCreation `json:"cache_creation,omitempty"`
	InputTokens              int64                `json:"input_tokens"`
	OutputTokens             int64                `json:"output_tokens"`
	CacheReadInputTokens     int64                `json:"cache_read_input_tokens,omitempty"`
	CacheCreationInputTokens int64                `json:"cache_creation_input_tokens,omitempty"`
}

// ClaudeUsageFromIR reverses the native input split without counting cache
// tokens twice. Cache writes retain the platform input rate unless overridden.
func ClaudeUsageFromIR(usage *Usage) ClaudeUsageResponse {
	if usage == nil {
		return ClaudeUsageResponse{}
	}
	read, write := usage.CachedTokens(), usage.CacheWriteTokens()
	five, hour := usage.CacheWriteTTLTokens()
	var creation *ClaudeCacheCreation
	if five > 0 || hour > 0 {
		creation = &ClaudeCacheCreation{FiveMinutes: &five, OneHour: &hour}
	}
	return ClaudeUsageResponse{CacheCreation: creation, InputTokens: clampNonNegative(usage.PromptTokens-read-write, usage.PromptTokens), OutputTokens: clampNonNegative(usage.CompletionTokens, usage.CompletionTokens), CacheReadInputTokens: read, CacheCreationInputTokens: write}
}
