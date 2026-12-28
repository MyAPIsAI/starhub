package controller

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"starhub/common"
	"strings"
	"time"

	"starhub/metric"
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
			adaptor, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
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
		adaptor, aerr := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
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
	outBody, err := convertChatRequest(adaptor, ch, ir, dto.InboundGemini, flow.req.modelName)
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

func geminiCompletion(req *dto.GeminiRequest) dto.GeminiCompletion {
	state := dto.GeminiCompletion{Expected: 1}
	if req.GenerationConfig.CandidateCount != nil {
		state.Expected = *req.GenerationConfig.CandidateCount
	}
	return state
}

func geminiFallbackOutput(result dto.GeminiResult) int64 {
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
	var result dto.GeminiResult
	if err := json.Unmarshal(body, &result); err != nil {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("invalid native Gemini response")}
	}
	completion := geminiCompletion(req)
	if err := completion.Observe(result); err != nil || !completion.Complete() {
		return attemptResult{outcome: attemptUncertain, cause: dto.ErrInvalidChatResponse}
	}
	status := 1
	if completion.Blocked {
		status = 2
		flow.attempt.RecordResourceResult(metric.ResourceCustomerError)
	}
	usage, err := dto.ParseGeminiUsage(body)
	if err != nil {
		return attemptResult{outcome: attemptUncertain, cause: dto.ErrInvalidChatResponse}
	}
	if usage != nil {
		flow.attempt.RecordUsage(usage.PromptTokens, usage.CompletionTokens)
	} else {
		usage = &relay.Usage{UsageSource: "estimated", PromptTokens: req.InputTokens, CompletionTokens: geminiFallbackOutput(result)}
	}
	writePassthroughBody(flow.w, resp, body)
	flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, Complete: true, HasOutput: dto.GeminiResponseHasOutput(result), Filtered: completion.Blocked})
	if flow.sw.writeError != nil {
		status = 3
	} else {
		flow.sw.RecordResponseComplete()
	}
	if status == 1 || usage.UsageSource != "estimated" || usage.CompletionTokens > 0 || ch.BillingPolicy.Exemption(flow.sw.billingFacts) != "" {
		settleNativeUsage(flow, ch, usage, status)
	}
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
	var output, pendingOutput int64
	completion := geminiCompletion(req)
	// Preserve wire fidelity on success while withholding the terminal frame
	// until EOF verifies that no provider error follows it.
	var pending bytes.Buffer
	writer := nativeStreamForwarder{flow.w}
	var streamErr error
	for {
		frame, err := reader.Next()
		if err != nil {
			streamErr = err
			break
		}
		if frame.Data == nil && !flow.sw.wrote {
			pending.Write(frame.Raw)
			continue
		}
		receivedAt := time.Now()
		var chunk dto.GeminiResult
		if frame.Data != nil {
			if json.Unmarshal(frame.Data, &chunk) != nil || bytes.Equal(bytes.TrimSpace(frame.Data), []byte("null")) {
				streamErr = dto.ErrInvalidChatResponse
				break
			}
			if err := completion.Observe(chunk); err != nil {
				streamErr = err
				break
			}
		}
		chunkOutput := geminiFallbackOutput(chunk)
		flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, HasOutput: dto.GeminiResponseHasOutput(chunk)})
		if chunkOutput > 0 {
			flow.attempt.RecordFirstContentAt(receivedAt)
		}
		if frame.Data != nil {
			parsed, err := dto.ParseGeminiUsage(frame.Data)
			if err != nil {
				streamErr = dto.ErrInvalidChatResponse
				break
			}
			if parsed != nil {
				usage = parsed
				flow.attempt.RecordUsage(usage.PromptTokens, usage.CompletionTokens)
			}
		}
		if completion.Complete() || !flow.sw.wrote && chunkOutput == 0 {
			pendingOutput += chunkOutput
			pending.Write(frame.Raw)
			continue
		}
		if pending.Len() > 0 {
			pending.Write(frame.Raw)
			frame.Raw = pending.Bytes()
		}
		_, streamErr = writer.Write(frame.Raw)
		pending.Reset()
		if streamErr == nil {
			streamErr = flow.sw.writeError
		}
		if streamErr != nil {
			break
		}
		output += chunkOutput + pendingOutput
		pendingOutput = 0
	}
	if errors.Is(streamErr, io.EOF) && completion.Complete() && pending.Len() > 0 {
		if _, err := writer.Write(pending.Bytes()); err != nil {
			streamErr = err
		} else if flow.sw.writeError != nil {
			streamErr = flow.sw.writeError
		} else {
			output += pendingOutput
		}
	}
	complete := errors.Is(streamErr, io.EOF) && completion.Complete()
	status := 1
	if !complete || completion.Blocked {
		status = 2
	}
	if complete && completion.Blocked {
		flow.attempt.RecordResourceResult(metric.ResourceCustomerError)
	}
	if usage == nil && (status == 1 || output > 0) {
		usage = &relay.Usage{UsageSource: "estimated", PromptTokens: req.InputTokens, CompletionTokens: output}
	}
	flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, Complete: complete, HasOutput: output+pendingOutput > 0, Filtered: completion.Blocked, Interrupted: !complete})
	if usage == nil && ch.BillingPolicy.Exemption(flow.sw.billingFacts) != "" {
		usage = &relay.Usage{UsageSource: "estimated"}
	}
	if complete && flow.sw.writeError == nil {
		flow.sw.RecordResponseComplete()
	}
	if usage != nil && (complete || flow.sw.wrote) {
		settleNativeUsage(flow, ch, usage, status)
	}
	if !complete {
		return attemptResult{outcome: attemptUncertain, cause: fmt.Errorf("incomplete Gemini stream: %w", streamErr), usage: usage}
	}
	outcome := attemptSuccess
	if status != 1 {
		outcome = attemptClientError
	}
	return attemptResult{outcome: outcome, statusCode: resp.StatusCode, usage: usage}
}
