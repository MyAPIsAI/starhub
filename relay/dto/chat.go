package dto

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"unicode/utf8"
)

// ErrUnsupportedConversion marks a request whose contract a converter
// cannot preserve (structured output, server-side tools, streamed tool
// calls). The retry loop skips such channels instead of failing the
// request, so the client reaches a channel able to honor the contract —
// and a request with no such channel fails loudly instead of silently
// losing the constraint.
var ErrUnsupportedConversion = errors.New("request cannot be converted without losing its contract")

// HasResponseFormat ignores JSON null and an explicit plain-text format.
func HasResponseFormat(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return false
	}
	var format struct {
		Type string `json:"type"`
	}
	return json.Unmarshal(trimmed, &format) != nil || format.Type != "text"
}

// InboundFormat identifies the protocol the client speaks. The chat relay
// parses any inbound format into the IR below and re-serializes responses
// (and error envelopes) back into the same format.
type InboundFormat string

const (
	InboundOpenAI InboundFormat = "openai"
	InboundClaude InboundFormat = "claude"
	InboundGemini InboundFormat = "gemini"
)

// ImageInput is an image attachment of a chat message, in either URL or
// base64 form (one of the two is set).
type ImageInput struct {
	URL       string // http(s) reference
	Base64    string // raw base64 payload (no data: prefix)
	MediaType string // e.g. "image/png"; empty means infer from URL
}

// ToolCall is one assistant tool invocation. Arguments stays a JSON string
// (the OpenAI wire format) so round-trips never reserialize user data.
type ToolCall struct {
	ThoughtSignature string
	ID               string
	Name             string
	Arguments        string
}

// Tool is a function/tool definition (converted to each provider's shape).
type Tool struct {
	Name        string
	Description string
	Parameters  json.RawMessage // JSON schema, passed through verbatim
}

// ChatMessage is the IR message. Roles: system, user, assistant, tool.
// A tool result carries ToolCallID (OpenAI tool_call_id / Claude
// tool_use_id) and ToolName (the invoked function's name; Gemini's
// functionResponse identifies results by name, not by call ID). An
// assistant tool call carries ToolCalls.
type ChatMessage struct {
	Role       string
	Text       string
	Images     []ImageInput
	ToolCalls  []ToolCall
	ToolCallID string
	ToolName   string
}

// ChatRequest is the IR of a chat completion request. Every inbound protocol
// parses into it and every channel adaptor serializes from it.
type ChatRequest struct {
	Model       string
	Messages    []ChatMessage
	MaxTokens   int64 // max_tokens / max_completion_tokens / Claude max_tokens
	Temperature *float64
	TopP        *float64
	Stop        []string
	Stream      bool
	Tools       []Tool
	ToolChoice  json.RawMessage // passed through; converters map the common shapes
	// ReasoningEffort is the portable thinking strength ("minimal", "low",
	// "medium" or "high"; from OpenAI reasoning_effort or a native thinking
	// config). Converters map it onto provider-specific controls.
	ReasoningEffort string
	// ResponseFormat is the structured-output contract in the OpenAI wire
	// shape ({"type":"json_object"} or {"type":"json_schema","json_schema":
	// {...}}). Converters map it onto provider-native controls and fail
	// closed (ErrUnsupportedConversion) when the target protocol cannot
	// express it, so the constraint is never silently dropped.
	ResponseFormat json.RawMessage
	// Seed and TopK are the sampling controls that map one-to-one onto the
	// providers that support them (OpenAI seed, Gemini topK/seed).
	Seed *int64
	TopK *int64
}

// ChatResponse is the IR of a non-stream chat completion (single choice).
type ChatResponse struct {
	BillingOutput   bool `json:"-"`
	BillingFiltered bool `json:"-"`
	ID              string
	Model           string
	Text            string
	ToolCalls       []ToolCall
	FinishReason    string // "stop", "length", "tool_calls", ...
	Usage           *Usage
}

// OutputText includes tool output in fallback accounting without JSON decoding.
func (r *ChatResponse) OutputText() string {
	var b strings.Builder
	b.WriteString(r.Text)
	for _, call := range r.ToolCalls {
		b.WriteString(call.Name)
		b.WriteString(call.Arguments)
	}
	return b.String()
}

// OutputText accounts for every streamed function name and argument fragment.
func (e *ChatStreamEvent) OutputText() string {
	var b strings.Builder
	b.WriteString(e.ReasoningDelta)
	b.WriteString(e.TextDelta)
	for _, call := range e.ToolCalls {
		b.WriteString(call.Name)
		b.WriteString(call.Fragment)
	}
	return b.String()
}

// ToolCallDelta is one streamed tool invocation. OpenAI slices the
// arguments into fragments (Index + fragment); Gemini delivers complete calls,
// while Claude and Bedrock also send argument fragments. The emitter reshapes the
// fragments onto the client's wire and groups them by Index.
type ToolCallDelta struct {
	ThoughtSignature string
	Index            int    // OpenAI tool_calls[].index; upstream parsers normalize to a tool ordinal
	ID               string // set on the first fragment, empty on continuations
	Name             string // set on the first fragment, empty on continuations
	Fragment         string // partial JSON (OpenAI) or the complete arguments
}

// ChatStreamEvent is one IR streaming event pulled from an upstream SSE
// stream. TextDelta accumulates into the assistant message; ToolCalls
// carries streamed tool invocations (grouped by Index); Usage snapshots
// the latest usage report (the final snapshot settles the bill).
type ChatStreamEvent struct {
	BillingOutput   bool `json:"-"`
	BillingFiltered bool `json:"-"`
	ReasoningDelta  string
	TextDelta       string
	FinishReason    string
	Usage           *Usage
	ToolCalls       []ToolCallDelta
}

// PromptText concatenates the text of all messages (the billing estimate
// input for the pre-charge).
func (r *ChatRequest) PromptText() string {
	if r == nil {
		return ""
	}
	parts := make([]string, 0, len(r.Messages))
	for _, m := range r.Messages {
		if m.Text != "" {
			parts = append(parts, m.Text)
		}
	}
	return strings.Join(parts, " ")
}

// FullInputText is the complete text a provider model reads: message text
// plus tool definitions and replayed function calls (name, arguments and
// results). The settlement fallback estimates on this so a usage-less
// upstream does not bill a tool-heavy request as one token.
func (r *ChatRequest) FullInputText() string {
	if r == nil {
		return ""
	}
	parts := make([]string, 0, len(r.Messages)+len(r.Tools))
	for _, t := range r.Tools {
		parts = append(parts, t.Name, t.Description, string(t.Parameters))
	}
	for _, m := range r.Messages {
		if m.Text != "" {
			parts = append(parts, m.Text)
		}
		if m.ToolName != "" {
			parts = append(parts, m.ToolName)
		}
		for _, call := range m.ToolCalls {
			parts = append(parts, call.Name, call.Arguments)
		}
	}
	return strings.Join(parts, " ")
}

// resolveToolNames fills ToolName of tool-result messages by looking up the
// matching assistant tool call (the OpenAI tool_call_id and Claude
// tool_use_id reference the call, while Gemini function responses carry the
// function name and optional matching ID).
func resolveToolNames(messages []ChatMessage) {
	for i := range messages {
		if messages[i].Role != "tool" || messages[i].ToolCallID == "" || messages[i].ToolName != "" {
			continue
		}
		for j := i - 1; j >= 0; j-- {
			if messages[j].Role != "assistant" {
				continue
			}
			for _, call := range messages[j].ToolCalls {
				if call.ID == messages[i].ToolCallID {
					messages[i].ToolName = call.Name
					break
				}
			}
			if messages[i].ToolName != "" {
				break
			}
		}
	}
}

// EstimateTokens is the char-based tokenizer approximation used by the
// pre-charge (roughly 4 chars per token).
func EstimateTokens(text string) int64 {
	return EstimateRuneTokens(int64(utf8.RuneCountInString(text)))
}

// EstimateRuneTokens applies the same rounding to incrementally observed text.
func EstimateRuneTokens(n int64) int64 {
	return (n + 3) / 4
}

// ValidateChatJSON rejects ambiguous JSON before routing or passthrough
// forwarding. Duplicate root-level fields and case-variant "model" field
// names are rejected so Go's case-insensitive struct decoding cannot
// disagree with the upstream's case-sensitive field handling about which
// model to authorize and execute. Extension fields remain case-sensitive
// and are forwarded verbatim.
func ValidateChatJSON(body []byte) error {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return errors.New("chat request must be a JSON object")
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	delim, ok := token.(json.Delim)
	if !ok || delim != '{' {
		return errors.New("chat request must be a JSON object")
	}
	seen := map[string]bool{}
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return err
		}
		name, ok := token.(string)
		if !ok || seen[name] {
			return errors.New("chat JSON contains duplicate or invalid fields")
		}
		seen[name] = true
		if name != "model" && strings.EqualFold(name, "model") {
			return errors.New("chat model field must use the exact lowercase name")
		}
		var v json.RawMessage
		if err := decoder.Decode(&v); err != nil {
			return err
		}
	}
	if _, err := decoder.Token(); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("chat request must contain exactly one JSON object")
	}
	return nil
}
