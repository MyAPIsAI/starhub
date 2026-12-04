package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

// RelayGemini forwards native model-path requests. Gemini-native channels
// receive the byte-faithful passthrough; every other chat channel is served
// through the IR conversion matrix (P3.2) and re-serialized as Gemini.
func RelayGemini(w http.ResponseWriter, r *http.Request) {
	req := relayRequestFromContext(r)
	parsed, err := dto.ParseGeminiRequest(req.body)
	if err == nil {
		err = relay.ValidateGeminiRequest(parsed)
	}
	if err == nil {
		_, _, err = dto.ParseGeminiPath("/v1beta/models/" + req.modelName + ":generateContent")
	}
	if err != nil {
		dto.WriteRelayError(w, 400, dto.InboundGemini, "invalid_request_error", "invalid_request_body", err.Error())
		return
	}
	// The IR conversion only needs to exist when a non-gemini channel is
	// selected; a failed IR parse (degenerate body shapes) falls back to
	// native-only routing instead of failing the request.
	ir, irErr := dto.ParseGeminiChatRequest(req.body)
	if irErr == nil {
		ir.Model = req.modelName
		ir.Stream = req.stream
	} else {
		previousCheck := req.channelCheck
		req.channelCheck = func(ch *model.Channel, group string) (bool, error) {
			if previousCheck != nil {
				ok, err := previousCheck(ch, group)
				if err != nil || !ok {
					return ok, err
				}
			}
			adaptor, err := relay.GetChatAdaptor(ch.Type)
			return err == nil && adaptor.NativeInboundFormat() == dto.InboundGemini, nil
		}
	}
	flow := newRelayFlow(r.Context(), w, req, dto.InboundGemini, "gemini")
	if irErr == nil {
		flow.chatIR = ir
	}
	defer flow.finish()
	if _, err := flow.pick(); err != nil {
		if errors.Is(err, model.ErrStrictAffinity) {
			return // pick() already wrote the 503 strict-affinity response.
		}
		if errors.Is(err, model.ErrNoChannel) {
			flow.exhausted()
		} else {
			flow.errorOut(500, "server_error", "internal_error", "failed to check eligible Gemini channels")
		}
		return
	}
	pre, err := req.reserveQuota(relay.EstimateGeminiPreConsumeQuotaWithPriceData(req.priceFor(flow.settleGroup()), parsed))
	if err != nil {
		writePreConsumeError(flow.w, dto.InboundGemini, err)
		return
	}
	flow.preQuota = pre
	defer flow.refundUnlessSettled()
	flow.runChannels(func(ch *model.Channel) attemptResult {
		adaptor, aerr := relay.GetChatAdaptor(ch.Type)
		if aerr != nil {
			return attemptResult{outcome: attemptUpstreamError, cause: fmt.Errorf("channel %d: %v", ch.ID, aerr)}
		}
		if adaptor.NativeInboundFormat() == dto.InboundGemini || irErr != nil {
			return relayGeminiNative(flow, ch, adaptor, req, parsed)
		}
		return geminiConvertedAttempt(flow, ch, adaptor, ir)
	})
}

// relayGeminiNative is the byte-faithful passthrough path of a gemini-native
// channel (the pre-conversion behavior).
func relayGeminiNative(flow *relayFlow, ch *model.Channel, adaptor channel.ChatAdaptor, req relayRequest, parsed *dto.GeminiRequest) attemptResult {
	key, index := flow.selectKey(ch)
	url := adaptor.ChatURL(ch.BaseURL, key, req.modelName, req.stream)
	resp, fail := flow.callUpstream(ch, adaptor, upstreamCall{method: http.MethodPost, url: url, contentType: "application/json", body: req.body, key: key, keyIdx: index, sideEffect: true})
	if fail != nil {
		return *fail
	}
	defer resp.Body.Close()
	if req.stream {
		return relayGeminiStream(flow, ch, resp, parsed)
	}
	return relayGeminiJSON(flow, ch, resp, parsed)
}

// geminiConvertedAttempt serves a native Gemini request through a
// non-gemini channel: the IR built from the native body is serialized into
// the channel protocol and the response is re-serialized as Gemini.
func geminiConvertedAttempt(flow *relayFlow, ch *model.Channel, adaptor channel.ChatAdaptor, ir *dto.ChatRequest) attemptResult {
	ir.Model = flow.req.modelName
	outBody, err := adaptor.ConvertChatRequest(ir)
	if err != nil {
		if errors.Is(err, dto.ErrUnsupportedConversion) {
			return attemptResult{outcome: attemptUnsupported, cause: err}
		}
		return attemptResult{outcome: attemptUpstreamError,
			cause: fmt.Errorf("channel %d: convert request: %v", ch.ID, err)}
	}
	key, index := flow.selectKey(ch)
	call := upstreamCall{
		method: http.MethodPost,
		url:    adaptor.ChatURL(ch.BaseURL, key, flow.req.modelName, flow.req.stream),
		body:   outBody,
		key:    key,
		keyIdx: index,
	}
	resp, fail := flow.callUpstream(ch, adaptor, call)
	if fail != nil {
		return *fail
	}
	defer resp.Body.Close()
	return convertedChatAttempt(flow, ch, adaptor, ir, dto.InboundGemini, resp)
}

type geminiAccounting struct {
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

func (result geminiAccounting) outcome() (int, bool) {
	if (len(result.Error) > 0 && string(result.Error) != "null") || (result.PromptFeedback.BlockReason != "" && result.PromptFeedback.BlockReason != "BLOCK_REASON_UNSPECIFIED") {
		return 2, true
	}
	if len(result.Candidates) == 0 {
		return 2, false
	}
	status := 1
	for _, candidate := range result.Candidates {
		switch candidate.FinishReason {
		case "", "FINISH_REASON_UNSPECIFIED":
			return 2, false
		case "STOP", "MAX_TOKENS":
		default:
			status = 2
		}
	}
	return status, true
}

// geminiCandidateCompletion tracks terminal evidence across interleaved candidates.
type geminiCandidateCompletion struct {
	expected int64
	finished map[int]bool
	failed   bool
	blocked  bool
}

func (c *geminiCandidateCompletion) observe(chunk geminiAccounting) (int, bool) {
	if c.finished == nil {
		c.finished = map[int]bool{}
	}
	if (len(chunk.Error) > 0 && string(chunk.Error) != "null") || (chunk.PromptFeedback.BlockReason != "" && chunk.PromptFeedback.BlockReason != "BLOCK_REASON_UNSPECIFIED") {
		c.blocked = true
		c.failed = true
	}
	for _, candidate := range chunk.Candidates {
		if candidate.Index < 0 || int64(candidate.Index) >= c.expected {
			c.failed = true
			continue
		}
		switch candidate.FinishReason {
		case "", "FINISH_REASON_UNSPECIFIED":
			continue
		case "STOP", "MAX_TOKENS":
		default:
			c.failed = true
		}
		c.finished[candidate.Index] = true
	}
	status := 1
	if c.failed {
		status = 2
	}
	return status, c.blocked || int64(len(c.finished)) == c.expected
}

func geminiFallbackOutput(result geminiAccounting) int64 {
	// Reuse native part accounting so function arguments and opaque thought
	// signatures are counted while inline image bytes remain excluded.
	var total int64
	for _, candidate := range result.Candidates {
		if len(candidate.Content) == 0 {
			continue
		}
		body, _ := json.Marshal(struct {
			Contents []json.RawMessage `json:"contents"`
		}{[]json.RawMessage{candidate.Content}})
		if parsed, err := dto.ParseGeminiRequest(body); err == nil {
			total += parsed.InputTokens
		}
	}
	return total
}

func relayGeminiJSON(flow *relayFlow, ch *model.Channel, resp *http.Response, req *dto.GeminiRequest) attemptResult {
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxModeResponseBytes+1))
	if err != nil || len(body) > maxModeResponseBytes {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("Gemini body could not be read within the response limit")}
	}
	var result geminiAccounting
	if err := json.Unmarshal(body, &result); err != nil {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("invalid native Gemini response")}
	}
	status, terminal := result.outcome()
	if req.GenerationConfig.CandidateCount != nil && status == 1 && int64(len(result.Candidates)) != *req.GenerationConfig.CandidateCount {
		terminal = false
	}
	if !terminal {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("upstream returned a nonterminal Gemini response")}
	}
	usage, err := dto.ParseGeminiUsage(body)
	if err != nil || usage == nil {
		usage = &relay.Usage{PromptTokens: req.InputTokens, CompletionTokens: geminiFallbackOutput(result)}
	}
	writePassthroughBody(flow.w, resp, body)
	settleNativeUsage(flow, ch, usage, status)
	outcome := attemptSuccess
	if status != 1 {
		outcome = attemptClientError
	}
	return attemptResult{outcome: outcome, statusCode: resp.StatusCode, usage: usage}
}

func relayGeminiStream(flow *relayFlow, ch *model.Channel, resp *http.Response, req *dto.GeminiRequest) attemptResult {
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("upstream did not return native Gemini SSE")}
	}
	flow.w.Header().Set("Content-Type", resp.Header.Get("Content-Type"))
	flow.w.Header().Set("Cache-Control", "no-cache")
	flow.w.Header().Set("X-Accel-Buffering", "no")
	reader := channel.NewRawSSEReader(resp.Body, maxModeResponseBytes, maxModeResponseBytes)
	var usage *relay.Usage
	var output int64
	status, terminal := 2, false
	expected := int64(1)
	if req.GenerationConfig.CandidateCount != nil {
		expected = *req.GenerationConfig.CandidateCount
	}
	completion := geminiCandidateCompletion{expected: expected}
	var streamErr error
	for {
		frame, err := reader.Next()
		receivedAt := time.Now()
		var chunk geminiAccounting
		parsed := err == nil && json.Unmarshal(frame.Data, &chunk) == nil
		if parsed && len(chunk.Candidates) > 0 {
			var content struct {
				Parts []struct {
					Text         string          `json:"text"`
					FunctionCall json.RawMessage `json:"functionCall"`
				} `json:"parts"`
			}
			if json.Unmarshal(chunk.Candidates[0].Content, &content) == nil {
				for _, part := range content.Parts {
					if part.Text != "" || len(part.FunctionCall) > 0 && string(part.FunctionCall) != "null" {
						flow.attempt.RecordFirstContentAt(receivedAt)
						break
					}
				}
			}
		}
		if len(frame.Raw) > 0 {
			_, writeErr := (nativeStreamForwarder{flow.w}).Write(frame.Raw)
			if writeErr == nil {
				writeErr = flow.sw.writeError
			}
			if writeErr != nil {
				streamErr = writeErr
				break
			}
		}
		if err != nil {
			streamErr = err
			break
		}
		if !parsed {
			continue
		}
		if len(chunk.Error) > 0 && string(chunk.Error) != "null" {
			flow.sw.RecordResponseError()
		}
		output += geminiFallbackOutput(chunk)
		if parsed, err := dto.ParseGeminiUsage(frame.Data); err == nil && parsed != nil {
			usage = parsed
		}
		status, terminal = completion.observe(chunk)
	}
	if !errors.Is(streamErr, io.EOF) || !terminal {
		status = 2
	}
	if usage == nil {
		usage = &relay.Usage{PromptTokens: req.InputTokens, CompletionTokens: output}
	}
	settleNativeUsage(flow, ch, usage, status)
	if !terminal || !errors.Is(streamErr, io.EOF) {
		return attemptResult{outcome: attemptUncertain, cause: fmt.Errorf("Gemini stream ended without a complete terminal response: %w", streamErr), usage: usage}
	}
	outcome := attemptSuccess
	if status != 1 {
		outcome = attemptClientError
	}
	return attemptResult{outcome: outcome, statusCode: resp.StatusCode, usage: usage}
}
