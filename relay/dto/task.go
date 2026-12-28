package dto

import (
	"encoding/json"
	"errors"
	"fmt"
)

var ErrEmptyTaskOutput = errors.New("successful task has no deliverable output")

// Task statuses (submit-and-poll lifecycle, P3.3).
const (
	TaskStatusSubmitted  = "submitted"
	TaskStatusInProgress = "in_progress"
	TaskStatusSucceeded  = "succeeded"
	TaskStatusFailed     = "failed"
	TaskStatusCancelled  = "cancelled"
)

// IsTerminalTaskStatus reports whether the status ends the lifecycle (and
// therefore triggers the final settlement).
func IsTerminalTaskStatus(status string) bool {
	switch status {
	case TaskStatusSucceeded, TaskStatusFailed, TaskStatusCancelled:
		return true
	}
	return false
}

// Task actions supported by the gateway.
const (
	TaskActionVideo = "video"
)

// Bounds for the Sora-style video task request. Multipliers are validated
// before the pre-charge so a hostile seconds/n combination cannot inflate
// the estimate.
const (
	MaxTaskSeconds = 60
	MaxTaskN       = 10
)

// TaskRequest is the normalized submit request of a task platform. It is
// persisted with the task so later polls can re-price the final bill.
type TaskRequest struct {
	Action string `json:"action"`
	Model  string `json:"model"`
	Prompt string `json:"prompt"`
	// MaxOutputTokens is a gateway reservation estimate, not a provider output limit.
	MaxOutputTokens int64 `json:"max_output_tokens,omitempty"`
	// EstimatedInputTokens overrides text estimates for provider-specific admission.
	// It is populated by adaptors, never read from the client's JSON body.
	EstimatedInputTokens *int64 `json:"estimated_input_tokens,omitempty"`
	// Video fields (action == "video").
	Seconds int                        `json:"seconds,omitempty"`
	Size    string                     `json:"size,omitempty"`
	N       int                        `json:"n,omitempty"`
	Extra   map[string]json.RawMessage `json:"extra,omitempty"`
}

// ParseVideoTaskRequest parses and validates a Sora-style video submit body
// ({model, prompt, seconds, size, n}).
func ParseVideoTaskRequest(body []byte) (*TaskRequest, error) {
	var raw struct {
		Model           string                     `json:"model"`
		MaxOutputTokens int64                      `json:"max_output_tokens"`
		Prompt          string                     `json:"prompt"`
		Seconds         *int                       `json:"seconds"`
		Size            string                     `json:"size"`
		N               *int                       `json:"n"`
		Extra           map[string]json.RawMessage `json:"extra"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, err
	}
	req := &TaskRequest{Action: TaskActionVideo, Model: raw.Model, MaxOutputTokens: raw.MaxOutputTokens, Prompt: raw.Prompt, Size: raw.Size, Extra: raw.Extra}
	if raw.Seconds != nil {
		req.Seconds = *raw.Seconds
	} else {
		req.Seconds = 4
	}
	if raw.N != nil {
		req.N = *raw.N
	} else {
		req.N = 1
	}
	if req.MaxOutputTokens < 0 || req.MaxOutputTokens > 1_000_000 {
		return nil, fmt.Errorf("max_output_tokens must be between 0 and 1000000")
	}
	if req.Model == "" {
		return nil, fmt.Errorf("the \"model\" field is required")
	}
	if req.Prompt == "" {
		return nil, fmt.Errorf("the \"prompt\" field is required")
	}
	if req.Seconds <= 0 || req.Seconds > MaxTaskSeconds {
		return nil, fmt.Errorf("seconds must be between 1 and %d, got %d", MaxTaskSeconds, req.Seconds)
	}
	if req.N <= 0 || req.N > MaxTaskN {
		return nil, fmt.Errorf("n must be between 1 and %d, got %d", MaxTaskN, req.N)
	}
	if req.Size != "" && !sizePattern.MatchString(req.Size) && req.Size != "auto" {
		return nil, fmt.Errorf("invalid size %q: expected <width>x<height>", req.Size)
	}
	return req, nil
}

// TaskResult is the normalized result of one upstream poll.
type TaskResult struct {
	FailureCode        string            `json:"failure_code,omitempty"`
	BillingFacts       map[string]string `json:"billing_facts,omitempty"`
	BillingFactError   string            `json:"billing_fact_error,omitempty"`
	Seconds            int               `json:"seconds,omitempty"`
	BillingEvidence    string            `json:"billing_evidence,omitempty"`
	UsageError         string            `json:"-"`
	BillingUsageSource string            `json:"billing_usage_source,omitempty"`
	Status             string            `json:"status"` // submitted / in_progress / succeeded / failed / cancelled
	Progress           int               `json:"progress"`
	FailReason         string            `json:"fail_reason,omitempty"`
	Outputs            []string          `json:"outputs,omitempty"` // video / music URLs
	Usage              *Usage            `json:"usage,omitempty"`
}

// TaskSubmitResponse is the client-facing submit response.
type TaskSubmitResponse struct {
	ID       string `json:"id"`
	Status   string `json:"status"`
	Progress int    `json:"progress"`
}

// TaskView is the client-facing task status document.
type TaskView struct {
	BillingStatus      string   `json:"billing_status,omitempty"`
	BillingError       string   `json:"billing_error,omitempty"`
	UsageDeadline      int64    `json:"usage_deadline,omitempty"`
	BillingUsageSource string   `json:"billing_usage_source,omitempty"`
	Usage              *Usage   `json:"usage,omitempty"`
	ID                 string   `json:"id"`
	Status             string   `json:"status"`
	Progress           int      `json:"progress"`
	VideoURL           string   `json:"video_url,omitempty"`
	Outputs            []string `json:"outputs,omitempty"`
	FailReason         string   `json:"fail_reason,omitempty"`
	Model              string   `json:"model,omitempty"`
	SubmitTime         int64    `json:"submit_time,omitempty"`
	CompleteTime       int64    `json:"complete_time,omitempty"`
}

// ParseVideoTaskSubmitResponse extracts the upstream task id from an OpenAI
// Sora-style submit response ({"id": "...", "status": "queued", ...}).
func ParseVideoTaskSubmitResponse(body []byte) (string, error) {
	var resp struct {
		ID     string `json:"id"`
		Status string `json:"status"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return "", err
	}
	if resp.ID == "" {
		if resp.Error != nil && resp.Error.Message != "" {
			return "", fmt.Errorf("upstream: %s", resp.Error.Message)
		}
		return "", fmt.Errorf("upstream response has no task id")
	}
	return resp.ID, nil
}

// ParseVideoTaskResult normalizes an OpenAI Sora-style poll response.
func ParseVideoTaskResult(body []byte) (*TaskResult, error) {
	var resp struct {
		Seconds  *int            `json:"seconds"`
		Usage    json.RawMessage `json:"usage"`
		ID       string          `json:"id"`
		Status   string          `json:"status"`
		Progress int             `json:"progress"`
		Error    *struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Video *struct {
			URL string `json:"url"`
		} `json:"video"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	usage, usageErr := ParseTaskUsage(resp.Usage)
	out := &TaskResult{Progress: resp.Progress, Usage: usage}
	facts, factErr := VideoTokenFacts(resp.Usage)
	out.BillingFacts = facts
	if factErr != nil {
		out.BillingFactError = factErr.Error()
	}
	if resp.Seconds != nil {
		if *resp.Seconds < 0 || *resp.Seconds > MaxTaskSeconds {
			out.BillingFactError = "invalid delivered video duration"
		} else {
			out.Seconds = *resp.Seconds
		}
	}
	if usageErr != nil {
		out.UsageError = usageErr.Error()
	}
	switch resp.Status {
	case "queued", "pending":
		out.Status = TaskStatusInProgress
	case "in_progress", "processing":
		out.Status = TaskStatusInProgress
	case "completed", "succeeded":
		out.Status = TaskStatusSucceeded
	case "failed", "error":
		out.Status = TaskStatusFailed
	case "cancelled", "canceled":
		out.Status = TaskStatusCancelled
	default:
		out.Status = TaskStatusInProgress
	}
	if resp.Error != nil {
		out.FailReason = resp.Error.Message
		out.FailureCode = resp.Error.Code
		if out.Status != TaskStatusSucceeded {
			out.Status = TaskStatusFailed
		}
	}
	if resp.Video != nil && resp.Video.URL != "" {
		out.Outputs = append(out.Outputs, resp.Video.URL)
	}
	return out, nil
}
