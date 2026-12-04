package dto

import (
	"encoding/json"
	"fmt"
)

// GeminiResult contains the completion evidence shared by native and converted responses.
type GeminiResult struct {
	Candidates []struct {
		Index        int             `json:"index"`
		Content      json.RawMessage `json:"content"`
		FinishReason string          `json:"finishReason"`
	} `json:"candidates"`
	PromptFeedback struct {
		BlockReason string `json:"blockReason"`
	} `json:"promptFeedback"`
	Error json.RawMessage `json:"error"`
}

// GeminiCompletion tracks all requested candidate indices across data frames.
type GeminiCompletion struct {
	Expected      int64
	finished      map[int]bool
	Blocked       bool
	promptBlocked bool
}

func (c *GeminiCompletion) Complete() bool {
	return c.promptBlocked || int64(len(c.finished)) == max(c.Expected, 1)
}

func (c *GeminiCompletion) Observe(result GeminiResult) error {
	if len(result.Error) > 0 && string(result.Error) != "null" {
		return fmt.Errorf("%w: Gemini returned an error", ErrInvalidChatResponse)
	}
	if reason := result.PromptFeedback.BlockReason; reason != "" && reason != "BLOCK_REASON_UNSPECIFIED" {
		if len(c.finished) > 0 {
			return ErrInvalidChatResponse
		}
		c.promptBlocked, c.Blocked = true, true
	}
	if c.finished == nil {
		c.finished = make(map[int]bool)
	}
	seen := make(map[int]bool, len(result.Candidates))
	for _, candidate := range result.Candidates {
		i := candidate.Index
		if c.promptBlocked || i < 0 || int64(i) >= max(c.Expected, 1) || seen[i] || c.finished[i] {
			return fmt.Errorf("%w: unexpected Gemini candidate index", ErrInvalidChatResponse)
		}
		seen[i] = true
		switch candidate.FinishReason {
		case "", "FINISH_REASON_UNSPECIFIED":
			continue
		case "STOP", "MAX_TOKENS":
		case "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION":
			c.Blocked = true
		default:
			return fmt.Errorf("%w: unsuccessful Gemini finish reason", ErrInvalidChatResponse)
		}
		c.finished[i] = true
	}
	return nil
}
