package relay

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"

	"starhub/relay/dto"
)

// WriteChatResponse serializes a non-stream IR chat response in the
// client's inbound format (P3.2 matrix: any inbound x any channel).
func WriteChatResponse(w http.ResponseWriter, inbound dto.InboundFormat, resp *dto.ChatResponse) error {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	if inbound == dto.InboundClaude {
		body, err := dto.BuildClaudeChatResponse(resp)
		if err != nil {
			return err
		}
		_, err = w.Write(body)
		return err
	}
	if inbound == dto.InboundGemini {
		body, err := dto.BuildGeminiChatResponse(resp)
		if err != nil {
			return err
		}
		_, err = w.Write(body)
		return err
	}
	id := resp.ID
	if id == "" {
		id = "chatcmpl-starhub"
	}
	finish := resp.FinishReason
	if finish == "" {
		finish = "stop"
	}
	message := map[string]any{"role": "assistant", "content": resp.Text}
	if len(resp.ToolCalls) > 0 {
		calls := make([]map[string]any, 0, len(resp.ToolCalls))
		for _, tc := range resp.ToolCalls {
			calls = append(calls, map[string]any{
				"id":   tc.ID,
				"type": "function",
				"function": map[string]any{
					"name":      tc.Name,
					"arguments": tc.Arguments,
				},
			})
		}
		message["tool_calls"] = calls
		if finish == "stop" {
			finish = "tool_calls"
		}
	}
	body := map[string]any{
		"id":      id,
		"object":  "chat.completion",
		"created": 0,
		"model":   resp.Model,
		"choices": []map[string]any{{
			"index":         0,
			"message":       message,
			"finish_reason": finish,
		}},
	}
	if resp.Usage != nil {
		body["usage"] = resp.Usage
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	_, err = w.Write(raw)
	return err
}

// ChatStreamEmitter serializes IR stream events in the client's inbound
// format. Events are buffered per protocol frame and flushed immediately.
type ChatStreamEmitter interface {
	// Emit writes one delta; it returns an error once the client is gone.
	Emit(ev *dto.ChatStreamEvent) error
	// Finish writes the terminal frames (usage + [DONE] / message_stop).
	Finish(usage *Usage, finishReason string) error
}

// NewChatStreamEmitter creates the emitter of an inbound format.
func NewChatStreamEmitter(w http.ResponseWriter, inbound dto.InboundFormat, model string) ChatStreamEmitter {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	if inbound == dto.InboundClaude {
		return &claudeStreamEmitter{w: w, model: model, usage: &Usage{}}
	}
	if inbound == dto.InboundGemini {
		return &geminiStreamEmitter{w: w}
	}
	return &openAIStreamEmitter{w: w, model: model}
}

// WriteChatStreamError terminates an interrupted SSE response without claiming
// successful completion or exposing provider messages, credentials or payloads.
func WriteChatStreamError(w http.ResponseWriter, inbound dto.InboundFormat) error {
	envelope := &dto.ErrorEnvelope{Type: "api_error", Code: "upstream_response_incomplete", Message: "The upstream response was interrupted. Check request logs for final usage and charges."}
	body := dto.BuildOpenAIErrorBody(envelope)
	prefix := "\n\ndata: "
	if inbound == dto.InboundClaude {
		body = dto.BuildClaudeErrorBody(envelope)
		prefix = "\n\nevent: error\ndata: "
	} else if inbound == dto.InboundGemini {
		body = dto.BuildGeminiErrorBody(http.StatusBadGateway, envelope.Message)
	}
	return writeSSE(w, prefix+string(body))
}

// openAIStreamEmitter re-serializes IR stream events as OpenAI chat
// completion chunks. Tool call deltas replay as delta.tool_calls fragments
// grouped by index (id and name ride the first fragment).
type openAIStreamEmitter struct {
	w       http.ResponseWriter
	model   string
	started bool
}

func (e *openAIStreamEmitter) Emit(ev *dto.ChatStreamEvent) error {
	delta := map[string]any{}
	if !e.started {
		delta["role"] = "assistant"
		e.started = true
	}
	if ev.TextDelta != "" {
		delta["content"] = ev.TextDelta
	}
	if len(ev.ToolCalls) > 0 {
		calls := make([]map[string]any, 0, len(ev.ToolCalls))
		for _, call := range ev.ToolCalls {
			entry := map[string]any{"index": call.Index}
			if call.ID != "" {
				entry["id"] = call.ID
				entry["type"] = "function"
			}
			function := map[string]any{}
			if call.Name != "" {
				function["name"] = call.Name
			}
			if call.Fragment != "" {
				function["arguments"] = call.Fragment
			}
			entry["function"] = function
			calls = append(calls, entry)
		}
		delta["tool_calls"] = calls
	}
	if len(delta) == 0 {
		return nil // finish-only events carry no client-visible delta
	}
	chunk := map[string]any{
		"id":      "chatcmpl-starhub",
		"object":  "chat.completion.chunk",
		"created": 0,
		"model":   e.model,
		"choices": []map[string]any{{
			"index":         0,
			"delta":         delta,
			"finish_reason": nil,
		}},
	}
	return writeSSE(e.w, "data: "+mustMarshalString(chunk))
}

func (e *openAIStreamEmitter) Finish(usage *Usage, finishReason string) error {
	if finishReason == "" {
		finishReason = "stop"
	}
	chunk := map[string]any{
		"id":      "chatcmpl-starhub",
		"object":  "chat.completion.chunk",
		"created": 0,
		"model":   e.model,
		"choices": []map[string]any{{
			"index":         0,
			"delta":         map[string]any{},
			"finish_reason": finishReason,
		}},
	}
	if usage != nil {
		chunk["usage"] = usage
	}
	if err := writeSSE(e.w, "data: "+mustMarshalString(chunk)); err != nil {
		return err
	}
	return writeSSE(e.w, "data: [DONE]")
}

// geminiStreamEmitter re-serializes IR stream events as native Gemini
// streamGenerateContent SSE payloads (data-only frames, no [DONE]). A tool
// call's fragments accumulate per index and flush as one functionCall part
// when the next call starts or the stream finishes.
type geminiStreamEmitter struct {
	w        http.ResponseWriter
	current  *dto.ToolCallDelta
	fragment strings.Builder
}

func (e *geminiStreamEmitter) Emit(ev *dto.ChatStreamEvent) error {
	for _, call := range ev.ToolCalls {
		if e.current != nil && e.current.Index != call.Index {
			if err := e.flushCurrent("", nil); err != nil {
				return err
			}
		}
		if e.current == nil {
			e.current = &dto.ToolCallDelta{Index: call.Index, ID: call.ID, Name: call.Name}
		}
		if call.ID != "" {
			e.current.ID = call.ID
		}
		if call.Name != "" {
			e.current.Name = call.Name
		}
		e.fragment.WriteString(call.Fragment)
	}
	if ev.TextDelta == "" {
		return nil // finish-only events carry no client-visible delta
	}
	chunk, err := dto.BuildGeminiStreamChunk(ev.TextDelta, "", nil)
	if err != nil {
		return err
	}
	return writeSSE(e.w, "data: "+string(chunk))
}

func (e *geminiStreamEmitter) flushCurrent(finish string, usage *Usage) error {
	if e.current == nil {
		return nil
	}
	args := e.fragment.String()
	name := e.current.Name
	e.current, e.fragment = nil, strings.Builder{}
	chunk, err := dto.BuildGeminiToolCallStreamChunk(name, args, finish, usage)
	if err != nil {
		return err
	}
	return writeSSE(e.w, "data: "+string(chunk))
}

func (e *geminiStreamEmitter) Finish(usage *Usage, finishReason string) error {
	if finishReason == "" {
		finishReason = "stop"
	}
	if e.current != nil {
		// The pending tool call's frame is the terminal one: it carries
		// the finish reason and the usage snapshot.
		return e.flushCurrent(finishReason, usage)
	}
	chunk, err := dto.BuildGeminiStreamChunk("", finishReason, usage)
	if err != nil {
		return err
	}
	return writeSSE(e.w, "data: "+string(chunk))
}

// claudeStreamEmitter re-serializes IR stream events as Claude SSE frames.
// Text rides the classic text content block; tool calls open tool_use
// blocks (the text block closes first — Claude requires sequential
// blocks) and stream their arguments as input_json_delta fragments.
type claudeStreamEmitter struct {
	w        http.ResponseWriter
	model    string
	usage    *Usage
	started  bool
	textOpen bool
	// nextBlock is the next content block index; toolBlocks maps the IR
	// tool index onto the opened tool_use block.
	nextBlock  int
	toolBlocks map[int]int
}

func (e *claudeStreamEmitter) start() error {
	e.started = true
	usage := dto.ClaudeUsageFromIR(e.usage)
	usage.OutputTokens = 0
	message := map[string]any{
		"id":    "msg_starhub",
		"type":  "message",
		"role":  "assistant",
		"model": e.model,
		"usage": usage,
	}
	return writeSSE(e.w, "event: message_start\ndata: "+mustMarshalString(map[string]any{
		"type": "message_start", "message": message,
	}))
}

func (e *claudeStreamEmitter) closeTextBlock() error {
	if !e.textOpen {
		return nil
	}
	e.textOpen = false
	return writeSSE(e.w, "event: content_block_stop\ndata: "+mustMarshalString(map[string]any{
		"type": "content_block_stop", "index": 0,
	}))
}

func (e *claudeStreamEmitter) Emit(ev *dto.ChatStreamEvent) error {
	if ev.Usage != nil {
		e.usage = ev.Usage.Clone()
	}
	if !e.started {
		if err := e.start(); err != nil {
			return err
		}
	}
	for _, call := range ev.ToolCalls {
		block, open := e.toolBlocks[call.Index]
		if !open {
			if err := e.closeTextBlock(); err != nil {
				return err
			}
			block = e.nextBlock
			e.nextBlock++
			if e.toolBlocks == nil {
				e.toolBlocks = map[int]int{}
			}
			e.toolBlocks[call.Index] = block
			id := call.ID
			if id == "" {
				id = fmt.Sprintf("toolu_starhub_%d", block)
			}
			name := call.Name
			if name == "" {
				name = "tool"
			}
			if err := writeSSE(e.w, "event: content_block_start\ndata: "+mustMarshalString(map[string]any{
				"type": "content_block_start", "index": block,
				"content_block": map[string]any{"type": "tool_use", "id": id, "name": name, "input": map[string]any{}},
			})); err != nil {
				return err
			}
		}
		if call.Fragment == "" {
			continue
		}
		if err := writeSSE(e.w, "event: content_block_delta\ndata: "+mustMarshalString(map[string]any{
			"type": "content_block_delta", "index": block,
			"delta": map[string]any{"type": "input_json_delta", "partial_json": call.Fragment},
		})); err != nil {
			return err
		}
	}
	if ev.TextDelta == "" {
		return nil
	}
	if !e.textOpen {
		e.textOpen = true
		if e.nextBlock == 0 {
			e.nextBlock = 1 // the text block is index 0
		}
		if err := writeSSE(e.w, "event: content_block_start\ndata: "+mustMarshalString(map[string]any{
			"type": "content_block_start", "index": 0,
			"content_block": map[string]any{"type": "text", "text": ""},
		})); err != nil {
			return err
		}
	}
	return writeSSE(e.w, "event: content_block_delta\ndata: "+mustMarshalString(map[string]any{
		"type": "content_block_delta", "index": 0,
		"delta": map[string]any{"type": "text_delta", "text": ev.TextDelta},
	}))
}

func (e *claudeStreamEmitter) Finish(usage *Usage, finishReason string) error {
	if usage != nil {
		e.usage = usage.Clone()
	}
	if !e.started {
		// Empty upstream stream: still emit a well-formed (empty) message.
		if err := e.start(); err != nil {
			return err
		}
	}
	if err := e.closeTextBlock(); err != nil {
		return err
	}
	// Close every open tool_use block (in block order).
	blocks := make([]int, 0, len(e.toolBlocks))
	for _, block := range e.toolBlocks {
		blocks = append(blocks, block)
	}
	sort.Ints(blocks)
	for _, block := range blocks {
		if err := writeSSE(e.w, "event: content_block_stop\ndata: "+mustMarshalString(map[string]any{
			"type": "content_block_stop", "index": block,
		})); err != nil {
			return err
		}
	}
	stopReason := claudeStopReason(finishReason)
	if err := writeSSE(e.w, "event: message_delta\ndata: "+mustMarshalString(map[string]any{
		"type":  "message_delta",
		"delta": map[string]any{"stop_reason": stopReason, "stop_sequence": nil},
		"usage": dto.ClaudeUsageFromIR(e.usage),
	})); err != nil {
		return err
	}
	return writeSSE(e.w, "event: message_stop\ndata: "+mustMarshalString(map[string]any{
		"type": "message_stop",
	}))
}

func claudeStopReason(finish string) string {
	switch finish {
	case "", "stop":
		return "end_turn"
	case "length":
		return "max_tokens"
	case "tool_calls":
		return "tool_use"
	}
	return finish
}

func writeSSE(w http.ResponseWriter, frame string) error {
	if _, err := fmt.Fprintf(w, "%s\n\n", frame); err != nil {
		return err
	}
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	return nil
}

func mustMarshalString(v any) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}
