package controller

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
)

// ---------------------------------------------------------------------------
// Embeddings / Rerank / TTS / STT: OpenAI-format passthrough modes. The
// client body is forwarded verbatim to an OpenAI-compatible channel; the
// mode-specific parsing only feeds validation and billing.
// ---------------------------------------------------------------------------

// RelayEmbeddings serves POST /v1/embeddings.
func RelayEmbeddings(w http.ResponseWriter, r *http.Request) {
	req := relayRequestFromContext(r)
	embeddingReq, err := dto.ParseEmbeddingRequest(req.body)
	if err != nil {
		writeModeError(w, http.StatusBadRequest, "invalid_request_error", "invalid_request_body", err.Error())
		return
	}
	promptEstimate := relay.EstimateTokens(embeddingReq.InputText()) + 1
	preQuota := relay.EstimatePreConsumeTokensWithPriceData(req.priceFor(req.billingGroup()), promptEstimate)

	runPassthroughMode(w, r, req, channel.RelayModeEmbeddings, preQuota,
		func(flow *relayFlow, ch *model.Channel, conv channel.ModeConverter, resp *http.Response) attemptResult {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, maxModeResponseBytes))
			resp.Body.Close()
			// Providers whose embeddings speak another wire format (Gemini)
			// answer in the OpenAI format after the conversion; the usage
			// block travels inside the converted body.
			if conv != nil {
				var converted []byte
				var cerr error
				if contextual, ok := conv.(channel.ModeResponseContextConverter); ok {
					converted, _, cerr = contextual.ConvertModeResponseForRequest(channel.RelayModeEmbeddings, req.modelName, req.body, body)
				} else {
					converted, _, cerr = conv.ConvertModeResponse(channel.RelayModeEmbeddings, body)
				}
				if cerr != nil {
					return attemptResult{outcome: attemptUpstreamError,
						cause: fmt.Errorf("channel %d: convert embedding response: %v", ch.ID, cerr)}
				}
				body = converted
			}
			writePassthroughBody(flow.w, resp, body)
			usage := &relay.Usage{}
			if parsed, err := dto.ParseEmbeddingUsage(body); err == nil && parsed != nil {
				usage.UsageSource = "upstream"
				usage.PromptTokens = parsed.PromptTokens
			}
			if usage.PromptTokens == 0 {
				usage.UsageSource = "estimated"
				usage.PromptTokens = promptEstimate
			}
			return settleModeAttempt(flow, ch, usage)
		})
}

// RelayRerank serves POST /v1/rerank.
func RelayRerank(w http.ResponseWriter, r *http.Request) {
	req := relayRequestFromContext(r)
	rerankReq, err := dto.ParseRerankRequest(req.body)
	if err != nil {
		writeModeError(w, http.StatusBadRequest, "invalid_request_error", "invalid_request_body", err.Error())
		return
	}
	promptEstimate := relay.EstimateTokens(rerankReq.InputText()) + 1
	preQuota := relay.EstimatePreConsumeTokensWithPriceData(req.priceFor(req.billingGroup()), promptEstimate)

	runPassthroughMode(w, r, req, channel.RelayModeRerank, preQuota,
		func(flow *relayFlow, ch *model.Channel, conv channel.ModeConverter, resp *http.Response) attemptResult {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, maxModeResponseBytes))
			resp.Body.Close()
			writePassthroughBody(flow.w, resp, body)
			usage := &relay.Usage{UsageSource: "estimated", PromptTokens: promptEstimate}
			if parsed, err := dto.ParseRerankUsage(body); err == nil && parsed != nil {
				if parsed.PromptTokens > 0 {
					usage.UsageSource = "upstream_adapted"
					usage.PromptTokens = parsed.PromptTokens
				}
				usage.CompletionTokens = parsed.CompletionTokens
			}
			return settleModeAttempt(flow, ch, usage)
		})
}

// RelayTTS serves POST /v1/audio/speech. The response is audio bytes: no
// usage report exists, so the settlement keeps the input-token estimate
// (billed-what-was-asked semantics).
func RelayTTS(w http.ResponseWriter, r *http.Request) {
	req := relayRequestFromContext(r)
	if _, err := dto.ParseTTSRequest(req.body); err != nil {
		writeModeError(w, http.StatusBadRequest, "invalid_request_error", "invalid_request_body", err.Error())
		return
	}

	// Pre-charge: per-call price or the input-token estimate.
	pd := req.priceFor(req.billingGroup())
	usage := &relay.Usage{}
	usage.UsageSource = "estimated"
	if !pd.IsPerCall() && !pd.IsExpression() {
		if ttsReq, err := dto.ParseTTSRequest(req.body); err == nil {
			usage.PromptTokens = relay.EstimateTokens(ttsReq.Input)
		}
	}
	preQuota := relay.ComputeUsageQuota(pd, usage)
	if preQuota < 1 {
		preQuota = 1
	}

	runPassthroughMode(w, r, req, channel.RelayModeTTS, preQuota,
		func(flow *relayFlow, ch *model.Channel, conv channel.ModeConverter, resp *http.Response) attemptResult {
			_ = conv // no converter serves TTS today; OpenAI passthrough only
			// Stream the audio through; the upstream may take a while.
			contentType := resp.Header.Get("Content-Type")
			if contentType == "" {
				contentType = "audio/mpeg"
			}
			flow.w.Header().Set("Content-Type", contentType)
			flow.w.WriteHeader(http.StatusOK)
			size, err := io.Copy(flow.w, io.LimitReader(resp.Body, maxModeResponseBytes))
			resp.Body.Close()
			if err != nil && size == 0 {
				return attemptResult{outcome: attemptUpstreamError,
					cause: fmt.Errorf("copy speech response: %v", err)}
			}
			// No usage report on the TTS path: bill the estimate (the
			// input text is the billed quantity).
			return settleModeAttempt(flow, ch, usage)
		})
}

// RelaySTT serves POST /v1/audio/transcriptions (multipart).
func RelaySTT(w http.ResponseWriter, r *http.Request) {
	relayAudioTranscription(w, r, channel.RelayModeSTT)
}

// RelaySTTTranslations serves POST /v1/audio/translations (multipart).
func RelaySTTTranslations(w http.ResponseWriter, r *http.Request) {
	relayAudioTranscription(w, r, channel.RelayModeSTTTranslation)
}

func relayAudioTranscription(w http.ResponseWriter, r *http.Request, mode channel.RelayMode) {
	req := relayRequestFromContext(r)
	form, err := common.ParseMultipartFormMeta(req.contentType, req.body)
	if err != nil {
		writeModeError(w, http.StatusBadRequest, "invalid_request_error", "invalid_request_body", err.Error())
		return
	}
	if !form.HasFile("file") {
		writeModeError(w, http.StatusBadRequest, "invalid_request_error", "missing_file",
			"the \"file\" multipart field is required")
		return
	}

	// STT billing: per-call price when configured, otherwise audio tokens
	// estimated from the file size (verbose_json responses carry the exact
	// duration at settle time).
	pd := req.priceFor(req.billingGroup())
	usage := &relay.Usage{}
	usage.UsageSource = "estimated"
	if !pd.IsPerCall() && !pd.IsExpression() {
		usage.PromptTokens = estimateAudioTokens(form.FileBytes())
	}
	preQuota := relay.ComputeUsageQuota(pd, usage)
	if preQuota < 1 {
		preQuota = 1
	}

	runPassthroughMode(w, r, req, mode, preQuota,
		func(flow *relayFlow, ch *model.Channel, conv channel.ModeConverter, resp *http.Response) attemptResult {
			_ = conv // no converter serves STT today; OpenAI passthrough only
			contentType := resp.Header.Get("Content-Type")
			if common.AssertJSONContentType(contentType) {
				body, _ := io.ReadAll(io.LimitReader(resp.Body, maxModeResponseBytes))
				resp.Body.Close()
				writePassthroughBody(flow.w, resp, body)
				if parsed, perr := dto.ParseTranscriptionResponse(body); perr == nil {
					if usage.PromptTokens == 0 || parsed.Duration > 0 {
						if parsed.Duration > 0 {
							// 1 audio token ~ 0.04s (25 tokens per second).
							usage.PromptTokens = int64(parsed.Duration*25 + 0.5)
							usage.UsageSource = "upstream_adapted"
						}
					}
				}
				return settleModeAttempt(flow, ch, usage)
			}
			// Audio passthrough (response_format on some providers).
			flow.w.Header().Set("Content-Type", contentType)
			flow.w.WriteHeader(http.StatusOK)
			_, _ = io.Copy(flow.w, io.LimitReader(resp.Body, maxModeResponseBytes))
			resp.Body.Close()
			return settleModeAttempt(flow, ch, usage)
		})
}

const maxModeResponseBytes = 64 << 20

// readBoundedBody reads up to limit bytes of an upstream response into a
// buffer. Content-Length is only a hint; short or longer bodies are still
// read up to the limit. Reading any tail separately avoids doubling a full
// body buffer just to discover EOF.
func readBoundedBody(resp *http.Response, limit int64) []byte {
	return readBoundedBodyInto(resp, limit, nil)
}

// readBoundedBodyInto reads into reusable storage. The caller owns the
// returned slice and may reuse its backing array after consuming the body.
func readBoundedBodyInto(resp *http.Response, limit int64, dst []byte) []byte {
	if limit <= 0 {
		return nil
	}
	dst = dst[:0]
	if resp.ContentLength > 0 && resp.ContentLength <= limit {
		if int64(cap(dst)) < resp.ContentLength {
			dst = make([]byte, 0, resp.ContentLength)
		}
		body := dst[:resp.ContentLength]
		n, err := io.ReadFull(resp.Body, body)
		body = body[:n]
		if err != nil || int64(n) == limit {
			return body
		}
		dst = body
	} else {
		dst = dst[:0]
	}
	// Read the remaining bytes directly into dst's spare capacity, growing
	// it with append. This avoids io.ReadAll's internal bytes.Buffer doubling
	// (which allocates ~2x the body for chunked responses) and avoids a
	// separate scratch buffer that would escape through the io.Reader
	// interface. Go's append growth factor (~1.25x for large slices) keeps
	// total allocation close to 1x the body size.
	for int64(len(dst)) < limit {
		if cap(dst)-len(dst) == 0 {
			dst = append(dst, 0)[:len(dst)] // force append growth
		}
		avail := cap(dst) - len(dst)
		remaining := limit - int64(len(dst))
		if int64(avail) > remaining {
			avail = int(remaining)
		}
		n, err := resp.Body.Read(dst[len(dst) : len(dst)+avail])
		dst = dst[:len(dst)+n]
		if err != nil {
			break
		}
		if n == 0 {
			break
		}
	}
	return dst
}

// estimateAudioTokens approximates the audio token count from the uploaded
// bytes. Audio tokens run at ~25/second; assuming a 128kbps stream (~16
// KB/s) this over-reserves for higher-bitrate files, the safe direction
// for a pre-charge (settle corrects with the verbose_json duration).
func estimateAudioTokens(fileBytes int64) int64 {
	if fileBytes <= 0 {
		return 1
	}
	tokens := fileBytes / 640
	if tokens < 1 {
		tokens = 1
	}
	return tokens
}

// modeLabel maps a RelayMode to the short metric label embedded in the
// request span.
func modeLabel(mode channel.RelayMode) string {
	switch mode {
	case channel.RelayModeEmbeddings:
		return "embeddings"
	case channel.RelayModeRerank:
		return "rerank"
	case channel.RelayModeTTS:
		return "tts"
	case channel.RelayModeSTT, channel.RelayModeSTTTranslation:
		return "stt"
	case channel.RelayModeImageGeneration, channel.RelayModeImageEdit:
		return "image"
	}
	return "passthrough"
}

// runPassthroughMode wraps the shared flow for the passthrough modes:
// validation happened above, the pre-charge is explicit, and every attempt
// replays the original body (multipart bodies keep their content-type).
// Providers implementing channel.ModeConverter own a mode end to end: the
// URL becomes model-aware, the request body is converted and the response
// is converted back into the OpenAI wire format.
func runPassthroughMode(w http.ResponseWriter, r *http.Request, req relayRequest,
	mode channel.RelayMode, preQuota int64, handle func(flow *relayFlow, ch *model.Channel, conv channel.ModeConverter, resp *http.Response) attemptResult) {

	if req.modelName == "" {
		writeModeError(w, http.StatusInternalServerError, "server_error", "internal_error", "request model is missing")
		return
	}

	pre, err := req.reserveQuota(preQuota)
	if err != nil {
		writePreConsumeError(w, "", err)
		return
	}

	flow := newRelayFlow(r.Context(), w, req, "", modeLabel(mode))
	flow.preQuota = pre
	defer flow.refundUnlessSettled()
	defer flow.finish()

	flow.runChannels(func(ch *model.Channel) attemptResult {
		adaptor, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
		if err != nil {
			return attemptResult{outcome: attemptUpstreamError,
				cause: fmt.Errorf("channel %d: %v", ch.ID, err)}
		}
		url, err := adaptor.ModeURL(ch.BaseURL, mode)
		outBody, outContentType := req.body, req.contentType
		var conv channel.ModeConverter
		if err != nil {
			var ok bool
			if conv, ok = adaptor.(channel.ModeConverter); !ok {
				return attemptResult{outcome: attemptUnsupported, cause: err}
			}
			upstreamModel := req.modelName
			if ch.RuntimeModel != "" {
				upstreamModel = ch.RuntimeModel
			}
			if url, err = conv.ModeURLForModel(ch.BaseURL, upstreamModel, mode); err != nil {
				return attemptResult{outcome: attemptUnsupported, cause: err}
			}
			if outBody, err = conv.ConvertModeRequest(mode, upstreamModel, req.body); err != nil {
				return attemptResult{outcome: attemptUnsupported, cause: err}
			}
			outContentType = "application/json"
		}
		key, keyIdx := flow.selectKey(ch)
		resp, fail := flow.callUpstream(ch, adaptor, upstreamCall{
			method:      http.MethodPost,
			url:         url,
			contentType: outContentType,
			body:        outBody,
			key:         key,
			keyIdx:      keyIdx,
		})
		if fail != nil {
			return *fail
		}
		return handle(flow, ch, conv, resp)
	})
}

// settleModeAttempt balances a successful passthrough attempt.
func settleModeAttempt(flow *relayFlow, ch *model.Channel, usage *relay.Usage) attemptResult {
	if usage == nil {
		usage = &relay.Usage{}
	}
	if !flow.sw.billingFacts.Observed {
		flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, Complete: flow.sw.writeError == nil, HasOutput: flow.sw.responseBytes > 0, Interrupted: flow.sw.writeError != nil})
	}
	if flow.sw.writeError == nil {
		flow.sw.RecordResponseComplete()
	}
	flow.annotateUsage(usage)
	usage.RequestProtocol = flow.req.protocol
	usage.RoutingFallback = flow.modelFallback || len(flow.trail) > 1 || ch.RuntimeStage != model.RoutingNormal
	err := relay.PostConsumeQuotaWithPrice(flow.channelPrice(ch, usage), flow.req.userID, flow.req.tokenID, flow.req.tokenName,
		flow.req.tokenUnlimited, ch.ID, flow.req.modelName, usage,
		flow.preQuota, flow.trailString(), time.Since(flow.startTime).Milliseconds(), middleware.CtxRequestIDValue(flow.ctx), flow.req.requestedModel)
	if err != nil {
		log.Printf("post consume quota failed: %s", relay.SettlementFailureMessage(err))
		service.NotifyBillingFailure(flow.req.userID, relay.SettlementFailureMessage(err))
		flow.observeSettlementFailure(err)
		flow.observePricingFailure(err)
	}
	flow.settled = relay.SettlementOwnsReservation(err)
	return attemptResult{outcome: attemptSuccess, statusCode: http.StatusOK, usage: usage}
}

func writePassthroughBody(w http.ResponseWriter, resp *http.Response, body []byte) {
	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/json"
	}
	w.Header().Set("Content-Type", contentType)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

func writeModeError(w http.ResponseWriter, status int, errType, code, message string) {
	dto.WriteRelayError(w, status, dto.InboundOpenAI, errType, code, message)
}
