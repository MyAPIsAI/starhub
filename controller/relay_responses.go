package controller

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"mime"
	"net/http"
	"strings"
	"time"

	"starhub/common"
	"starhub/internal/upstream"
	"starhub/metric"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
)

// RelayResponses forwards native foreground Responses JSON and SSE while
// retaining the gateway's authorization, reservation and settlement flow.
func RelayResponses(w http.ResponseWriter, r *http.Request) {
	req := relayRequestFromContext(r)
	parsed, err := dto.ParseResponsesRequest(req.body)
	if parsed != nil {
		parsed.Compact = r.URL.Path == "/v1/responses/compact"
	}
	if err == nil {
		err = relay.ValidateResponsesRequest(parsed)
	}
	if err != nil {
		writeModeError(w, 400, "invalid_request_error", "invalid_request_body", err.Error())
		return
	}
	if parsed.Compact && parsed.Stream {
		writeModeError(w, 400, "invalid_request_error", "invalid_request_body", "compaction does not support streaming")
		return
	}
	if ref, ok := r.Context().Value(common.CtxResponseReference).(*model.ResponseReference); ok {
		if ref.PromptTokens+ref.CompletionTokens > math.MaxInt64-parsed.InputTokens {
			writeModeError(w, 400, "invalid_request_error", "context_length_exceeded", "stored response context exceeds the gateway limit")
			return
		}
		parsed.InputTokens += ref.PromptTokens + ref.CompletionTokens
	}
	previousCheck := req.channelCheck
	ref, _ := r.Context().Value(common.CtxResponseReference).(*model.ResponseReference)
	confirmedOnly := ref == nil && req.requestedModel != req.modelName
	var routes map[responsesRouteKey]responsesRouteCoverage
	req.channelCheck = func(ch *model.Channel, group string) (bool, error) {
		if routes == nil {
			var err error
			routes, err = readResponsesRoutes(r.Context(), req.modelName, confirmedOnly)
			if err != nil {
				return false, err
			}
		}
		if !routes[responsesRouteKey{req.modelName, group}].channels[ch.ID] || !service.HasResponsesEndpoint(ch) {
			return false, nil
		}
		if previousCheck != nil {
			if allowed, err := previousCheck(ch, group); err != nil || !allowed {
				return allowed, err
			}
		}
		keys := service.ResponsesCredentials(ch, req.modelName, confirmedOnly, ch.RuntimePublication != nil).Eligible
		if ref != nil {
			key, enabled := model.ResponseCredential(ch, ref.CredentialIdentity)
			if !enabled || !keys[upstream.CredentialID(key)] {
				return false, nil
			}
		}
		ch.RuntimeKeys = keys
		return len(keys) > 0, nil
	}
	var lease *model.ResponseConversationLease
	if conversation, ok := r.Context().Value(common.CtxResponseConversation).(*model.ResponseConversation); ok {
		lease = &model.ResponseConversationLease{Conversation: conversation, Nonce: common.GenerateSessionKey()}
		r = r.WithContext(common.WithValues(r.Context(), common.CtxResponseConversationLease, lease))
	}
	flow := newRelayFlow(r.Context(), w, req, dto.InboundOpenAI, "responses")
	defer flow.finish()
	defer func() {
		if lease != nil && lease.Claimed && !lease.Done && !lease.Sent && !lease.Handoff {
			_ = model.FinishResponseConversation(lease.Conversation.ID, lease.Nonce, "")
		}
	}()
	if _, err := flow.pick(); err != nil {
		if errors.Is(err, model.ErrStrictAffinity) {
			return // pick() already wrote the 503 strict-affinity response.
		}
		if errors.Is(err, model.ErrNoChannel) {
			flow.exhausted()
		} else {
			flow.errorOut(500, "server_error", "internal_error", "failed to check eligible Responses channels")
		}
		return
	}
	pre, err := req.reserveQuota(relay.EstimateResponsesPreConsumeQuotaWithPriceData(req.priceFor(flow.settleGroup()), parsed))
	if err != nil {
		writePreConsumeError(flow.w, dto.InboundOpenAI, err)
		return
	}
	flow.preQuota = pre
	defer flow.refundUnlessSettled()
	if lease != nil {
		if err := model.ClaimResponseConversation(lease.Conversation, lease.Nonce); err != nil {
			flow.errorOut(409, "invalid_request_error", "conversation_changed", "conversation changed or another turn is active")
			return
		}
		lease.Claimed = true
	}
	flow.runChannels(func(ch *model.Channel) attemptResult {
		adaptor, _ := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
		url, _ := adaptor.ModeURL(ch.BaseURL, channel.RelayModeResponses)
		if parsed.Compact {
			url = strings.TrimRight(url, "/") + "/compact"
		}
		key, index := flow.selectKey(ch)
		if ref, ok := r.Context().Value(common.CtxResponseReference).(*model.ResponseReference); ok {
			var enabled bool
			key, enabled = model.ResponseCredential(ch, ref.CredentialIdentity)
			if !enabled {
				return attemptResult{outcome: attemptUnsupported}
			}
			for i, k := range ch.Keys() {
				if k == key {
					index = i
					break
				}
			}
		}
		capture, err := captureResponseReference(flow, ch, key, parsed)
		if err != nil {
			return attemptResult{outcome: attemptUpstreamError, cause: errors.New("Responses ownership scope could not be captured")}
		}
		if parsed.Compact {
			capture = nil
		}
		var background *model.Task
		if parsed.Background {
			background, err = beginBackgroundResponse(flow, ch, capture, parsed)
			if err != nil {
				flow.errorOut(500, "server_error", "background_snapshot_unavailable", "background billing responsibility could not be persisted")
				return attemptResult{outcome: attemptUncertain}
			}
		}
		if lease != nil {
			lease.Sent = true
		}
		resp, fail := flow.callUpstream(ch, adaptor, upstreamCall{method: http.MethodPost, url: url, contentType: "application/json", body: req.body, key: key, keyIdx: index, sideEffect: true})
		if fail != nil {
			if lease != nil && fail.outcome != attemptUncertain {
				lease.Sent = false
			}
			if background != nil {
				if fail.outcome != attemptUncertain {
					_, _ = service.FailBackgroundSubmission(background, "Provider rejected background submission")
				}
				fail.outcome = attemptUncertain
			}
			return *fail
		}
		defer resp.Body.Close()
		if background != nil {
			return relayBackgroundResponse(flow, resp, background)
		}
		var result attemptResult
		if parsed.Stream {
			result = relayResponsesStream(flow, ch, resp, parsed, capture)
		} else {
			result = relayResponsesJSON(flow, ch, resp, parsed, capture)
		}
		if result.outcome == attemptSuccess && !parsed.Compact && ch.RuntimePublication == nil &&
			ch.ResponsesProbeState(flow.req.modelName, index) == model.ResponsesUnknown {
			saveCtx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), time.Second)
			_ = model.RecordResponsesSuccess(saveCtx, ch, flow.req.modelName, index)
			cancel()
		}
		return result
	})
}

type responseAccounting struct {
	Error             *responseFailure `json:"error"`
	IncompleteDetails *struct {
		Reason string `json:"reason"`
	} `json:"incomplete_details"`
	Object string          `json:"object"`
	ID     string          `json:"id"`
	Status string          `json:"status"`
	Output json.RawMessage `json:"output"`
	Store  *bool           `json:"store"`
}

func responseOutcome(status string) (int, bool) {
	switch status {
	case "completed", "incomplete":
		return 1, true
	case "failed":
		return 2, true
	case "cancelled":
		return 3, true
	}
	return 0, false
}

func responsesFallbackUsage(req *dto.ResponsesRequest, output json.RawMessage, text string) *relay.Usage {
	tokens := dto.EstimateTokens(text)
	if len(output) > 0 && string(output) != "null" {
		body, _ := json.Marshal(struct {
			Model string          `json:"model"`
			Input json.RawMessage `json:"input"`
		}{req.Model, output})
		if parsed, err := dto.ParseResponsesRequest(body); err == nil {
			tokens = max(tokens, parsed.InputTokens)
		}
	}
	return &relay.Usage{UsageSource: "estimated", PromptTokens: req.InputTokens, CompletionTokens: tokens}
}

func settleNativeUsage(flow *relayFlow, ch *model.Channel, usage *relay.Usage, status int) {
	flow.annotateUsage(usage)
	usage.RequestProtocol = flow.req.protocol
	usage.RoutingFallback = flow.modelFallback || len(flow.trail) > 1 || ch.RuntimeStage != model.RoutingNormal
	usage.RequestStatus = status
	err := relay.PostConsumeQuotaWithPrice(flow.channelPrice(ch, usage), flow.req.userID, flow.req.tokenID, flow.req.tokenName, flow.req.tokenUnlimited, ch.ID, flow.req.modelName, usage, flow.preQuota, flow.trailString(), time.Since(flow.startTime).Milliseconds(), middleware.CtxRequestIDValue(flow.ctx), flow.req.requestedModel)
	if err != nil {
		log.Printf("%s quota settlement failed: %s", flow.mode, relay.SettlementFailureMessage(err))
		service.NotifyBillingFailure(flow.req.userID, relay.SettlementFailureMessage(err))
		flow.observeSettlementFailure(err)
		flow.observePricingFailure(err)
	}
	flow.settled = relay.SettlementOwnsReservation(err)
}

func relayResponsesJSON(flow *relayFlow, ch *model.Channel, resp *http.Response, req *dto.ResponsesRequest, capture *responseReferenceCapture) attemptResult {
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxModeResponseBytes+1))
	if err != nil || len(body) > maxModeResponseBytes {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("Responses body could not be read within the response limit")}
	}
	var result responseAccounting
	if err := json.Unmarshal(body, &result); err != nil || result.ID == "" {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("invalid native Responses object")}
	}
	status, terminal := responseOutcome(result.Status)
	if req.Compact && result.Object == "response.compaction" {
		status, terminal = 1, true
	}
	if !terminal {
		return attemptResult{outcome: attemptUncertain, cause: errors.New("upstream returned a nonterminal foreground Response")}
	}
	resourceResult := responsesResourceResult(result)
	if req.Compact && result.Object == "response.compaction" {
		resourceResult = metric.ResourceSuccess
	}
	flow.attempt.RecordResourceResult(resourceResult)
	usage, usageErr := dto.ParseResponsesUsage(body)
	if usageErr == nil && usage != nil {
		flow.attempt.RecordUsage(usage.PromptTokens, usage.CompletionTokens)
	}
	if usageErr != nil || usage == nil {
		usage = responsesFallbackUsage(req, result.Output, "")
		if status != 1 && usage.CompletionTokens == 0 {
			usage = &relay.Usage{}
		}
	}
	flow.w.Header().Set("X-StarHub-Response-Reference", observeResponseReference(flow, capture, result, usage))
	writePassthroughBody(flow.w, resp, body)
	if flow.sw.writeError == nil {
		flow.sw.RecordResponseComplete()
	}
	flow.sw.RecordBillingFacts(responsePolicyFacts(result, "", true))
	settleNativeUsage(flow, ch, usage, status)
	outcome := attemptSuccess
	if status != 1 {
		outcome = attemptClientError
	}
	return attemptResult{outcome: outcome, statusCode: resp.StatusCode, usage: usage}
}

type nativeStreamForwarder struct{ w http.ResponseWriter }

func (f nativeStreamForwarder) Write(p []byte) (int, error) {
	n, err := f.w.Write(p)
	if flusher, ok := f.w.(http.Flusher); ok {
		flusher.Flush()
	}
	return n, err
}

func relayResponsesStream(flow *relayFlow, ch *model.Channel, resp *http.Response, req *dto.ResponsesRequest, capture *responseReferenceCapture) attemptResult {
	mediaType, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if mediaType != "text/event-stream" {
		flow.attempt.MarkContentTimingUnknown()
		return relayResponsesJSON(flow, ch, resp, req, capture)
	}
	flow.w.Header().Add("Trailer", "X-StarHub-Response-Reference")
	flow.w.Header().Set("Content-Type", resp.Header.Get("Content-Type"))
	flow.w.Header().Set("Cache-Control", "no-cache")
	flow.w.Header().Set("X-Accel-Buffering", "no")
	reader := channel.NewRawSSEReader(resp.Body, maxModeResponseBytes, maxModeResponseBytes)
	var usage *relay.Usage
	var output json.RawMessage
	var terminalResponse responseAccounting
	var text strings.Builder
	status, terminal := 2, false
	var streamErr error
	for {
		frame, readErr := reader.Next()
		receivedAt := time.Now()
		streamErr = readErr
		if readErr == nil && frame.Data != nil {
			var event struct {
				Error    *responseFailure   `json:"error"`
				Code     string             `json:"code"`
				Type     string             `json:"type"`
				Delta    json.RawMessage    `json:"delta"`
				Response responseAccounting `json:"response"`
			}
			if err := json.Unmarshal(frame.Data, &event); err != nil {
				streamErr = fmt.Errorf("invalid Responses SSE data: %w", err)
			} else {
				if event.Type == "" {
					streamErr = errors.New("Responses SSE event has no type")
				}
				switch event.Type {
				case "response.output_text.delta", "response.function_call_arguments.delta", "response.custom_tool_call_input.delta", "response.reasoning_summary_text.delta", "response.reasoning_text.delta", "response.refusal.delta":
					var delta string
					if err := json.Unmarshal(event.Delta, &delta); err != nil {
						streamErr = fmt.Errorf("invalid Responses content delta: %w", err)
					} else if delta != "" {
						flow.attempt.RecordFirstContentAt(receivedAt)
						text.WriteString(delta)
					}
				default:
					if strings.HasSuffix(event.Type, ".delta") {
						flow.attempt.MarkContentTimingUnknown()
					}
				}
				switch event.Type {
				case "response.completed", "response.incomplete", "response.failed", "response.cancelled":
					status, terminal = responseOutcome(event.Response.Status)
					if !terminal || event.Type != "response."+event.Response.Status || event.Response.ID == "" {
						terminal = false
						streamErr = errors.New("invalid Responses terminal event")
					}
					output = append(json.RawMessage(nil), event.Response.Output...)
					terminalResponse = event.Response
				case "error":
					status, terminal = 2, true
					terminalResponse = responseAccounting{Status: "failed", Error: event.Error}
					if terminalResponse.Error == nil {
						terminalResponse.Error = &responseFailure{Code: event.Code}
					}
				}
				// Nonterminal zero totals are placeholders. Only a valid terminal
				// event can establish an authoritative zero usage report.
				if parsed, err := dto.ParseResponsesUsage(frame.Data); err == nil && parsed != nil && (parsed.TotalTokens() > 0 || terminal) {
					usage = parsed
					flow.attempt.RecordUsage(parsed.PromptTokens, parsed.CompletionTokens)
				}
				if terminal {
					flow.attempt.RecordResourceResult(responsesResourceResult(terminalResponse))
					if status == 1 {
						// Empty or unsupported output has no reliable first-content time.
						flow.attempt.MarkContentTimingUnknown()
					}
				}
			}
		}
		if streamErr != nil && flow.ctx.Err() == nil {
			flow.attempt.RecordResourceResult(metric.ResourceFailure)
		}
		// Forward only original bytes, after observing the current event. Earlier
		// writes can still delay subsequent reads through synchronous backpressure.
		if len(frame.Raw) > 0 {
			_, writeErr := (nativeStreamForwarder{flow.w}).Write(frame.Raw)
			if writeErr == nil {
				writeErr = flow.sw.writeError
			}
			if writeErr != nil {
				streamErr = writeErr
				flow.attempt.RecordResourceResult(metric.ResourceCancelled)
				break
			}
		}
		if terminal || streamErr != nil {
			break
		}
	}
	if !terminal {
		status = 2
		terminalResponse = responseAccounting{}
		if flow.ctx.Err() != nil || flow.sw.writeError != nil {
			flow.attempt.RecordResourceResult(metric.ResourceCancelled)
		} else {
			// A foreground stream must contain a valid terminal event. Keep the
			// control outcome uncertain to forbid retrying an executed request.
			flow.attempt.RecordResourceResult(metric.ResourceFailure)
		}
	}
	if flow.attempt.ResourceResult() == metric.ResourceFailure {
		flow.span.MarkStreamInterrupted()
	}
	if terminal && streamErr == nil {
		flow.sw.RecordResponseComplete()
	}
	if usage == nil || !terminal && usage.TotalTokens() == 0 {
		usage = responsesFallbackUsage(req, output, text.String())
		if status != 1 && usage.CompletionTokens == 0 {
			usage = &relay.Usage{}
		}
	}
	flow.w.Header().Set("X-StarHub-Response-Reference", observeResponseReference(flow, capture, terminalResponse, usage))
	facts := responsePolicyFacts(terminalResponse, text.String(), terminal && streamErr == nil)
	facts.Interrupted = !terminal || streamErr != nil
	flow.sw.RecordBillingFacts(facts)
	settleNativeUsage(flow, ch, usage, status)
	if !terminal || streamErr != nil {
		return attemptResult{outcome: attemptUncertain, statusCode: resp.StatusCode, cause: fmt.Errorf("Responses stream stopped: %w", streamErr), usage: usage}
	}
	outcome := attemptSuccess
	if status != 1 {
		outcome = attemptClientError
	}
	return attemptResult{outcome: outcome, statusCode: resp.StatusCode, usage: usage}
}
