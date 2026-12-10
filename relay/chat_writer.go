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
			entry := map[string]any{
				"id":   tc.ID,
				"type": "function",
				"function": map[string]any{
					"name":      tc.Name,
					"arguments": tc.Arguments,
				},
			}
			dto.OpenAIExtraContent(entry, tc.ThoughtSignature)
			calls = append(calls, entry)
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
	if ev.ReasoningDelta != "" {
		delta["reasoning_content"] = ev.ReasoningDelta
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
			dto.OpenAIExtraContent(entry, call.ThoughtSignature)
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
// call's fragments accumulate independently and flush only after every call
// has been validated at the end of the stream.
type geminiStreamEmitter struct {
	w     http.ResponseWriter
	calls map[int]*geminiBufferedCall
}

type geminiBufferedCall struct {
	dto.ToolCall
	args strings.Builder
}

func (e *geminiStreamEmitter) Emit(ev *dto.ChatStreamEvent) error {
	for _, call := range ev.ToolCalls {
		if e.calls == nil {
			e.calls = map[int]*geminiBufferedCall{}
		}
		current := e.calls[call.Index]
		if current == nil {
			current = &geminiBufferedCall{}
			e.calls[call.Index] = current
		}
		if call.ID != "" {
			current.ID = call.ID
		}
		if call.Name != "" {
			current.Name = call.Name
		}
		if call.ThoughtSignature != "" {
			current.ThoughtSignature = call.ThoughtSignature
		}
		current.args.WriteString(call.Fragment)
	}
	if ev.ReasoningDelta != "" {
		chunk := map[string]any{"candidates": []any{map[string]any{
			"index": 0, "content": map[string]any{"role": "model", "parts": []any{map[string]any{"text": ev.ReasoningDelta, "thought": true}}},
		}}}
		if err := writeSSE(e.w, "data: "+mustMarshalString(chunk)); err != nil {
			return err
		}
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

func (e *geminiStreamEmitter) Finish(usage *Usage, finishReason string) error {
	if finishReason == "" {
		finishReason = "stop"
	}
	if len(e.calls) > 0 && finishReason != "content_filter" {
		indices := make([]int, 0, len(e.calls))
		for index := range e.calls {
			indices = append(indices, index)
		}
		sort.Ints(indices)
		calls := make([]dto.ToolCall, 0, len(indices))
		for _, index := range indices {
			call := e.calls[index]
			call.Arguments = call.args.String()
			calls = append(calls, call.ToolCall)
		}
		chunk, err := dto.BuildGeminiChatResponse(&dto.ChatResponse{ToolCalls: calls, FinishReason: finishReason, Usage: usage})
		if err != nil {
			return err
		}
		return writeSSE(e.w, "data: "+string(chunk))
	}
	chunk, err := dto.BuildGeminiStreamChunk("", finishReason, usage)
	if err != nil {
		return err
	}
	return writeSSE(e.w, "data: "+string(chunk))
}

// claudeStreamEmitter buffers tools and subsequent text so interleaved
// calls become sequential complete Claude content blocks.
type claudeStreamEmitter struct {
	w            http.ResponseWriter
	model        string
	usage        *Usage
	started      bool
	textOpen     bool
	textBlock    int
	textKind     string
	buffered     []*claudeBufferedBlock
	pendingTools map[int]*claudeBufferedBlock
	nextBlock    int
}

type claudeBufferedBlock struct {
	reasoning bool
	text      strings.Builder
	call      *dto.ToolCallDelta
	fragments []string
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
		"type": "content_block_stop", "index": e.textBlock,
	}))
}

func (e *claudeStreamEmitter) Emit(ev *dto.ChatStreamEvent) error {
	if ev.Usage != nil {
		e.usage = ev.Usage.Clone()
	}
	for _, call := range ev.ToolCalls {
		if err := e.closeTextBlock(); err != nil {
			return err
		}
		if e.pendingTools == nil {
			e.pendingTools = map[int]*claudeBufferedBlock{}
		}
		block := e.pendingTools[call.Index]
		if block == nil {
			block = &claudeBufferedBlock{call: &dto.ToolCallDelta{Index: call.Index}}
			e.pendingTools[call.Index] = block
			e.buffered = append(e.buffered, block)
		}
		if call.ID != "" {
			block.call.ID = call.ID
		}
		if call.Name != "" {
			block.call.Name = call.Name
		}
		if call.Fragment != "" {
			block.fragments = append(block.fragments, call.Fragment)
		}
	}
	if err := e.emitText(ev.ReasoningDelta, true); err != nil {
		return err
	}
	return e.emitText(ev.TextDelta, false)
}

func (e *claudeStreamEmitter) emitText(value string, reasoning bool) error {
	if value == "" {
		return nil
	}
	if len(e.buffered) > 0 {
		last := e.buffered[len(e.buffered)-1]
		if last.call != nil || last.reasoning != reasoning {
			e.buffered = append(e.buffered, &claudeBufferedBlock{reasoning: reasoning})
		}
		e.buffered[len(e.buffered)-1].text.WriteString(value)
		return nil
	}
	if !e.started {
		if err := e.start(); err != nil {
			return err
		}
	}
	kind, field := "text", "text"
	if reasoning {
		kind, field = "thinking", "thinking"
	}
	if e.textOpen && e.textKind != kind {
		if err := e.closeTextBlock(); err != nil {
			return err
		}
	}
	if !e.textOpen {
		e.textOpen = true
		e.textKind = kind
		e.textBlock = e.nextBlock
		e.nextBlock++
		if err := writeSSE(e.w, "event: content_block_start\ndata: "+mustMarshalString(map[string]any{
			"type": "content_block_start", "index": e.textBlock,
			"content_block": map[string]any{"type": kind, field: ""},
		})); err != nil {
			return err
		}
	}
	return writeSSE(e.w, "event: content_block_delta\ndata: "+mustMarshalString(map[string]any{
		"type": "content_block_delta", "index": e.textBlock,
		"delta": map[string]any{"type": kind + "_delta", field: value},
	}))
}

func (e *claudeStreamEmitter) Finish(usage *Usage, finishReason string) error {
	if usage != nil {
		e.usage = usage.Clone()
	}
	if finishReason == "content_filter" {
		e.buffered = nil
	}
	// Validate every buffered call before emitting executable tool content.
	for _, block := range e.buffered {
		if block.call != nil {
			if _, err := dto.GeminiToolArguments(block.call.Name, strings.Join(block.fragments, "")); err != nil {
				return err
			}
		}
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
	for _, buffered := range e.buffered {
		index := e.nextBlock
		e.nextBlock++
		content := map[string]any{"type": "text", "text": ""}
		if buffered.reasoning {
			content = map[string]any{"type": "thinking", "thinking": ""}
		}
		if call := buffered.call; call != nil {
			id := call.ID
			if id == "" {
				id = fmt.Sprintf("toolu_starhub_%d", index)
			}
			content = map[string]any{"type": "tool_use", "id": id, "name": call.Name, "input": map[string]any{}}
		}
		if err := writeSSE(e.w, "event: content_block_start\ndata: "+mustMarshalString(map[string]any{"type": "content_block_start", "index": index, "content_block": content})); err != nil {
			return err
		}
		fragments := buffered.fragments
		if buffered.call == nil {
			fragments = []string{buffered.text.String()}
		}
		for _, fragment := range fragments {
			delta := map[string]any{"type": "text_delta", "text": fragment}
			if buffered.reasoning {
				delta = map[string]any{"type": "thinking_delta", "thinking": fragment}
			}
			if buffered.call != nil {
				delta = map[string]any{"type": "input_json_delta", "partial_json": fragment}
			}
			if err := writeSSE(e.w, "event: content_block_delta\ndata: "+mustMarshalString(map[string]any{"type": "content_block_delta", "index": index, "delta": delta})); err != nil {
				return err
			}
		}
		if err := writeSSE(e.w, "event: content_block_stop\ndata: "+mustMarshalString(map[string]any{"type": "content_block_stop", "index": index})); err != nil {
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
	case "content_filter":
		return "refusal"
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
