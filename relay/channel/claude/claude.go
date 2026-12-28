// Package claude implements the Anthropic Claude channel adaptor: the
// P3.1 representative of a "different auth header" provider (x-api-key +
// anthropic-version instead of a bearer token).
package claude

import (
	"fmt"
	"io"
	"net/http"
	"starhub/common"
	"strings"

	"starhub/relay/channel"
	"starhub/relay/dto"
)

const (
	defaultBaseURL   = "https://api.anthropic.com"
	anthropicVersion = "2023-06-01"
	maxResponseBytes = 32 << 20
)

type Adaptor struct{}

// New returns the stateless Claude adaptor.
func New() *Adaptor { return &Adaptor{} }

func (Adaptor) Name() string                           { return "claude" }
func (Adaptor) NativeInboundFormat() dto.InboundFormat { return dto.InboundClaude }

func (Adaptor) ChatURL(baseURL, _, _ string, _ bool) string {
	return trimBase(baseURL) + "/v1/messages"
}

func (Adaptor) ModeURL(_ string, _ channel.RelayMode) (string, error) {
	return "", channel.ErrUnsupportedMode
}

func (Adaptor) RealtimeURL(_, _ string) (string, error) {
	return "", channel.ErrUnsupportedMode
}

func (Adaptor) PrepareRequest(req *http.Request, apiKey string, _ []byte) error {
	if apiKey != "" {
		req.Header.Set("x-api-key", apiKey)
	}
	req.Header.Set("anthropic-version", anthropicVersion)
	return nil
}

// PreparePassthroughBody forwards a Claude inbound body unchanged (Claude
// streams always carry usage in message_start / message_delta).
func (Adaptor) PreparePassthroughBody(body []byte, _ bool) ([]byte, error) {
	return body, nil
}

func (Adaptor) ConvertChatRequest(ir *dto.ChatRequest) ([]byte, error) {
	return dto.BuildClaudeChatRequest(ir)
}

// HandlePassthroughResponse relays a native Claude response to the client
// while extracting usage for settlement.
func (Adaptor) HandlePassthroughResponse(w http.ResponseWriter, resp *http.Response, stream bool) (*dto.Usage, string, error) {
	if !stream {
		body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
		if err != nil {
			return nil, "", err
		}
		ir, err := dto.ParseClaudeChatResponse(body)
		if err != nil {
			return nil, "", err
		}
		common.ObserveResponseBilling(w, common.ResponseBillingFacts{Observed: true, Complete: true, HasOutput: ir.BillingOutput || strings.TrimSpace(ir.OutputText()) != "", Filtered: common.FilteredFinish(ir.FinishReason)})
		writeJSONHead(w, resp)
		if _, err := w.Write(body); err != nil {
			return ir.Usage, ir.OutputText(), err
		}
		if observer, ok := w.(interface{ RecordResponseComplete() }); ok {
			observer.RecordResponseComplete()
		}
		return ir.Usage, ir.OutputText(), nil
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	flusher, canFlush := w.(http.Flusher)

	reader := channel.NewSSEReader(resp.Body)
	var accounting dto.ClaudeUsageAccumulator
	var content strings.Builder
	for {
		line, err := reader.Next()
		if err != nil {
			if err == io.EOF {
				err = io.ErrUnexpectedEOF
			}
			return accounting.Snapshot(), content.String(), err
		}
		if line.Event != "" {
			if _, err := fmt.Fprintf(w, "event: %s\n", line.Event); err != nil {
				return accounting.Snapshot(), content.String(), err
			}
		}
		if line.Data != "" {
			if _, err := fmt.Fprintf(w, "data: %s\n", line.Data); err != nil {
				return accounting.Snapshot(), content.String(), err
			}
		}
		if _, err := fmt.Fprint(w, "\n"); err != nil {
			return accounting.Snapshot(), content.String(), err
		}
		if canFlush {
			flusher.Flush()
		}
		if line.Data == "" {
			continue
		}
		ev, perr := dto.ParseClaudeStreamEvent([]byte(line.Data))
		if perr != nil {
			return accounting.Snapshot(), content.String(), perr
		}
		if _, err := accounting.Merge(ev.UsageFields); err != nil {
			return accounting.Snapshot(), content.String(), err
		}
		common.ObserveResponseBilling(w, common.ResponseBillingFacts{Observed: true, Complete: ev.Type == "message_stop", HasOutput: ev.BillingOutput || strings.TrimSpace(ev.TextDelta+ev.JSONFragment+ev.ToolName) != "", Filtered: common.FilteredFinish(ev.StopReason)})
		switch ev.Type {
		case "content_block_start":
			content.WriteString(ev.ToolName)
		case "error":
			if observer, ok := w.(interface{ RecordResponseError() }); ok {
				observer.RecordResponseError()
			}
			return accounting.Snapshot(), content.String(), fmt.Errorf("upstream sent a stream error")
		case "message_stop":
			if observer, ok := w.(interface{ RecordResponseComplete() }); ok {
				observer.RecordResponseComplete()
			}
			return accounting.Snapshot(), content.String(), nil
		case "content_block_delta":
			if ev.TextDelta != "" {
				if observer, ok := w.(interface{ RecordFirstContent() }); ok {
					observer.RecordFirstContent()
				}
			}
			content.WriteString(ev.TextDelta)
			content.WriteString(ev.JSONFragment)
		}
	}
}

// ParseChatResponse reads a non-stream Claude response into IR.
func (Adaptor) ParseChatResponse(resp *http.Response) (*dto.ChatResponse, error) {
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return nil, err
	}
	return dto.ParseClaudeChatResponse(body)
}

// StreamChatEvents wraps a Claude SSE stream into IR events.
func (Adaptor) StreamChatEvents(resp *http.Response) (channel.ChatStreamReader, error) {
	return &streamReader{reader: channel.NewSSEReader(resp.Body), closer: resp.Body, toolOrdinals: map[int]int{}}, nil
}

type streamReader struct {
	reader     *channel.SSEReader
	closer     io.Closer
	accounting dto.ClaudeUsageAccumulator
	done       bool
	// toolOrdinals maps Claude's content block index onto the sequential
	// tool ordinal of the IR event (text blocks share the block coordinate
	// space and are simply not mapped).
	toolOrdinals map[int]int
	nextOrdinal  int
}

func (s *streamReader) Next() (*dto.ChatStreamEvent, error) {
	if s.done {
		return nil, io.EOF
	}
	for {
		line, err := s.reader.Next()
		if err != nil {
			if err == io.EOF {
				err = io.ErrUnexpectedEOF
			}
			return nil, err
		}
		if line.Data == "" {
			continue
		}
		ev, perr := dto.ParseClaudeStreamEvent([]byte(line.Data))
		if perr != nil {
			return nil, perr
		}
		snapshot, err := s.accounting.Merge(ev.UsageFields)
		if err != nil {
			return nil, err
		}
		switch ev.Type {
		case "error":
			return nil, fmt.Errorf("upstream sent a stream error")
		case "message_start":
			if ev.UsageFields != nil {
				return &dto.ChatStreamEvent{Usage: snapshot}, nil
			}
			continue
		case "content_block_stop":
			delete(s.toolOrdinals, ev.BlockIndex)
			continue
		case "content_block_start", "content_block_delta", "message_delta", "message_stop":
		default:
			continue // ping / unrelated content_block_start shapes
		}
		out := &dto.ChatStreamEvent{
			BillingOutput: ev.BillingOutput,
			TextDelta:     ev.TextDelta,
			FinishReason:  openAIFinishReason(ev.StopReason),
		}
		ordinal, seen := s.toolOrdinals[ev.BlockIndex]
		if ev.ToolID != "" || ev.ToolName != "" || (seen && ev.JSONFragment != "") {
			if !seen {
				ordinal = s.nextOrdinal
				s.toolOrdinals[ev.BlockIndex] = ordinal
				s.nextOrdinal++
			}
			out.ToolCalls = append(out.ToolCalls, dto.ToolCallDelta{
				Index:    ordinal,
				ID:       ev.ToolID,
				Name:     ev.ToolName,
				Fragment: ev.JSONFragment,
			})
		}
		if ev.UsageFields != nil || ev.Type == "message_stop" {
			out.Usage = snapshot
		}
		if ev.Type == "message_stop" {
			s.done = true
		}
		return out, nil
	}
}

func (s *streamReader) Close() error {
	if s.closer != nil {
		return s.closer.Close()
	}
	return nil
}

func openAIFinishReason(claudeReason string) string {
	switch claudeReason {
	case "end_turn", "stop_sequence":
		return "stop"
	case "max_tokens":
		return "length"
	case "tool_use":
		return "tool_calls"
	}
	return claudeReason
}

func writeJSONHead(w http.ResponseWriter, resp *http.Response) {
	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/json"
	}
	w.Header().Set("Content-Type", contentType)
	w.WriteHeader(http.StatusOK)
}

func trimBase(baseURL string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		base = defaultBaseURL
	}
	return base
}
