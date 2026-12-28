package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"starhub/common"
	"starhub/internal/channelguard"
	"starhub/internal/traffic"
	"starhub/internal/upstream"
	"starhub/metric"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay"
	"starhub/relay/channel"
	"starhub/relay/dto"
	"starhub/service"
	"starhub/setting"
)

var upstreamHTTPClient = &http.Client{Timeout: 10 * time.Minute}

// statusWriter wraps http.ResponseWriter to capture the response status
// code so the metric layer can classify the request outcome without
// poking at the writer from every error path.
type statusWriter struct {
	billingFacts  common.ResponseBillingFacts
	responseBytes int64
	http.ResponseWriter
	status             int
	wrote              bool
	firstContent       func()
	writeError         error
	responseCompleted  bool
	responseErrorSent  bool
	onResponseComplete func()
}

func (w *statusWriter) RecordResponseError() { w.responseErrorSent = true }

func (w *statusWriter) RecordResponseComplete() {
	if w.writeError == nil && w.wrote && w.status >= 200 && w.status < 300 {
		w.responseCompleted = true
		if w.onResponseComplete != nil {
			w.onResponseComplete()
		}
	}
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *statusWriter) RecordFirstContent() {
	if w.firstContent != nil {
		w.firstContent()
	}
}

func newStatusWriter(w http.ResponseWriter) *statusWriter {
	return &statusWriter{ResponseWriter: w, status: http.StatusOK}
}

func (w *statusWriter) WriteHeader(code int) {
	if !w.wrote {
		if code >= 400 {
			common.ClearRelayRouteHeaders(w.Header())
		}
		w.status = code
		w.wrote = true
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if !w.wrote {
		w.status = http.StatusOK
		w.wrote = true
	}
	n, err := w.ResponseWriter.Write(b)
	w.responseBytes += int64(n)
	if err == nil && n != len(b) {
		err = io.ErrShortWrite
	}
	if err != nil && w.writeError == nil {
		w.writeError = err
	}
	return n, err
}

// Flush delegates to the underlying writer so SSE streaming keeps its
// real-time push behavior through the wrapper.
func (w *statusWriter) Flush() {
	_ = w.FlushError()
}

func (w *statusWriter) FlushError() error {
	if !w.wrote {
		w.WriteHeader(http.StatusOK)
	}
	err := http.NewResponseController(w.ResponseWriter).Flush()
	if err != nil && !errors.Is(err, http.ErrNotSupported) && w.writeError == nil {
		w.writeError = err
	}
	return err
}

// upstreamRequestID extracts the provider's request-id from the response
// headers so an operator can correlate a slow attempt with the upstream's
// own logs. Different providers use different header names.
func upstreamRequestID(resp *http.Response) string {
	for _, h := range []string{"X-Request-Id", "Request-Id", "X-Amzn-Requestid", "CF-RAY"} {
		if v := strings.TrimSpace(resp.Header.Get(h)); v != "" && len(v) <= 64 && !strings.ContainsFunc(v, func(r rune) bool { return r < 33 || r > 126 }) {
			return v
		}
	}
	return ""
}

// attemptOutcome classifies how one upstream attempt ended.
type attemptOutcome int

const (
	// attemptSuccess: the response was relayed to the client and billed.
	attemptSuccess attemptOutcome = iota
	// attemptClientError: 4xx — the upstream response was passed through and
	// the retry loop must stop (the request itself is broken or unauthorized).
	attemptClientError
	// attemptUpstreamError: 5xx, timeout or network error — safe to retry on
	// another channel.
	attemptUpstreamError
	// attemptUnsupported: the channel does not serve this relay mode — skip
	// it and keep looking, without poisoning the error trail.
	attemptUnsupported
	// attemptUncertain: the upstream may have executed the request but the
	// result is indeterminate (e.g. local persistence failed after upstream
	// accepted a side-effecting operation). Must not be retried across
	// channels; affinity is preserved. The attempt function must write the
	// error response before returning this value.
	attemptUncertain
)

type attemptResult struct {
	outcome    attemptOutcome
	usage      *relay.Usage
	content    string
	cause      error
	statusCode int // upstream status code (for 4xx/5xx classification); 0 when none
}

// relayRequest is the per-request state every relay mode shares (extracted
// from the middleware chain context).
type relayRequest struct {
	requestedCapabilities []string
	quotaReservationID    string
	fallbacks             []middleware.SmartFallback
	fallbackPricing       map[string]map[string]relay.PriceData
	userID                int64
	tokenID               int64
	tokenName             string
	tokenUnlimited        bool
	group                 string
	userGroup             string
	autoGroups            []string
	modelName             string
	requestedModel        string
	protocol              string
	body                  []byte
	contentType           string
	stream                bool
	prefixHash            string // prompt-prefix scope for prefix-cache affinity
	channelCheck          func(*model.Channel, string) (bool, error)
	chainAdmission        func() error
	pricing               map[string]relay.PriceData
	pricingErr            error
	// Request fields consumed by rule-driven affinity (path, user-agent and
	// headers). Populated from *http.Request by relayRequestFromContext.
	requestPath string
	userAgent   string
	header      http.Header
}

func relayRequestFromContext(r *http.Request) relayRequest {
	ctx := r.Context()
	req := relayRequest{
		quotaReservationID: common.NewNanoReservationID(),
		userID:             ctxValueInt64(ctx, common.CtxUserID),
		tokenID:            ctxValueInt64(ctx, common.CtxTokenID),
		tokenName:          ctxValueString(ctx, common.CtxTokenName),
		tokenUnlimited:     ctxValueBool(ctx, common.CtxTokenUnlimited),
		group:              ctxValueString(ctx, common.CtxUsingGroup),
		userGroup:          ctxValueString(ctx, common.CtxUserGroup),
		modelName:          ctxValueString(ctx, common.CtxRequestModel),
		requestedModel:     ctxValueString(ctx, common.CtxRequestedModel),
		contentType:        ctxValueString(ctx, common.CtxRequestContentType),
		stream:             ctxValueBool(ctx, common.CtxRequestStream),
		prefixHash:         ctxValueString(ctx, common.CtxRequestPrefixHash),
	}
	req.autoGroups, _ = ctx.Value(common.CtxAutoGroups).([]string)
	req.channelCheck, _ = ctx.Value(common.CtxSmartChannelCheck).(func(*model.Channel, string) (bool, error))
	req.chainAdmission, _ = ctx.Value(common.CtxSmartChainAdmission).(func() error)
	req.protocol = "OpenAI"
	if r.URL.Path == "/v1/messages" {
		req.protocol = "Anthropic"
	}
	if strings.HasPrefix(r.URL.Path, "/v1beta/models/") {
		req.protocol = "Gemini"
	}
	if req.requestedModel == "" {
		req.requestedModel = req.modelName
	}
	req.body, _ = ctx.Value(common.CtxRequestBody).([]byte)
	req.requestedCapabilities = middleware.TelemetryCapabilities(r, req.body)
	req.requestPath = r.URL.Path
	req.userAgent = r.UserAgent()
	req.header = r.Header
	groups := []string{req.billingGroup()}
	if req.group == common.AutoGroup {
		groups = append(groups, req.autoGroups...)
	}
	req.fallbacks, _ = ctx.Value(common.CtxSmartFallbacks).([]middleware.SmartFallback)
	names := []string{req.modelName}
	for _, candidate := range req.fallbacks {
		names = append(names, candidate.Model)
	}
	req.pricingErr = model.EnsureModelPricing(r.Context(), names)
	req.pricing = relay.CapturePricing(req.modelName, groups, req.userGroup)
	req.fallbackPricing = map[string]map[string]relay.PriceData{}
	for _, candidate := range req.fallbacks {
		req.fallbackPricing[candidate.Model] = relay.CapturePricing(candidate.Model, groups, req.userGroup)
	}
	return req
}

func (req relayRequest) priceFor(group string) *relay.PriceData {
	if price, ok := req.pricing[group]; ok {
		price.QuotaReservationID = req.quotaReservationID
		if common.IsNanoReservationID(req.quotaReservationID) {
			price.AmountUnit = common.MoneyUnitNano
		}
		return &price
	}
	// Direct internal callers may construct relayRequest without HTTP context.
	p := relay.NewPriceDataWithUserGroup(req.modelName, group, req.userGroup)
	p.QuotaReservationID = req.quotaReservationID
	if common.IsNanoReservationID(req.quotaReservationID) {
		p.AmountUnit = common.MoneyUnitNano
	}
	return p
}

func (req relayRequest) pricingRequirements() []model.PricingRequirement {
	versions := map[string]int64{}
	add := func(prices map[string]relay.PriceData) {
		for _, price := range prices {
			if version, found := versions[price.ModelName]; !found || price.PriceVersion < version {
				versions[price.ModelName] = price.PriceVersion
			}
		}
	}
	add(req.pricing)
	for _, prices := range req.fallbackPricing {
		add(prices)
	}
	if len(versions) == 0 {
		price := req.priceFor(req.billingGroup())
		versions[req.modelName] = price.PriceVersion
	}
	result := make([]model.PricingRequirement, 0, len(versions))
	for name, version := range versions {
		result = append(result, model.PricingRequirement{Model: name, Version: version})
	}
	return result
}

func (req relayRequest) reserveQuota(amount int64, operation ...string) (int64, error) {
	if req.pricingErr != nil {
		return 0, model.ErrPricingNotReady
	}
	ids := append([]string{req.quotaReservationID}, operation...)
	return relay.PreConsumePricedQuotaAmount(req.userID, req.tokenID, req.tokenUnlimited, amount, req.pricingRequirements(), ids...)
}

// billingGroup returns the group used for the pre-charge: the first auto
// group when the using group is "auto" (cheapest-first), otherwise the
// using group itself.
func (req relayRequest) billingGroup() string {
	if req.group == common.AutoGroup && len(req.autoGroups) > 0 {
		return req.autoGroups[0]
	}
	return req.group
}

// relayFlow drives channel selection and the failover retry loop shared by
// every relay mode. The caller provides the per-mode attempt function; the
// flow owns the trail bookkeeping, the terminal error surface and the
// pre-payment state (refund / settle).
type relayFlow struct {
	routingTrace   *model.RoutingTraceAttempt
	protection     relayProtection
	lastUpstream   relayProtection
	protectedSkips map[string]bool
	chatIR         *dto.ChatRequest
	modelFallback  bool
	vendor         string
	cancel         context.CancelFunc
	ctx            context.Context
	w              http.ResponseWriter
	req            relayRequest
	inbound        dto.InboundFormat // error envelope format; "" defaults to openai
	preQuota       int64
	settled        bool
	tried          map[int64]bool
	trail          []string
	lastErr        error
	unsupported    int
	sent           int    // actual upstream send attempts (unsupported skips excluded)
	uncertain      bool   // a side-effecting attempt may have executed upstream
	budgetStop     bool   // stopped because the total attempt budget was exhausted
	currentGroup   string // group of the current attempt (for auto-group walk)
	groupIdx       int    // cursor into req.autoGroups (auto-group mode)
	routingStage   model.RoutingStage
	stageSkipped   map[relaySkipKey]bool
	startTime      time.Time // request start for duration_ms logging

	lastChannelID int64 // last selected channel for the terminal failure log

	// Observability (P5): the request-level span and the current attempt
	// span. The attempt span is set by runChannels before each attempt
	// and read by callUpstream / the streaming loops to record TTFT.
	span            *metric.RequestSpan
	attempt         *metric.AttemptSpan
	sw              *statusWriter
	mode            string // relay mode for the metric label (chat, embeddings, ...)
	upstreamCancels []context.CancelFunc

	// Affinity bookkeeping per request (used by pick and noteAffinity).
	affinityPreferred        int64 // channel picked by affinity (0 when none)
	affinityKeyIdx           int   // key index used for the current attempt (-1 = none)
	affinityFailed           bool  // true when the affinity channel failed this request
	affinityCounted          bool  // true when affinity hit/miss has been counted
	affinityReadinessCounted bool  // true when rule bypass preconditions have been counted

	// Rule-driven affinity (P27 phase 1): resolved once per request from the
	// configured routing_affinity_rules. When affinityRuleUsed is true the
	// legacy TokenID-based stickiness is bypassed and noteAffinity records
	// into the rule cache instead of the legacy store.
	affinityMeta         service.AffinityMeta
	affinityRuleResolved bool
	affinityRuleGroup    string
	affinityRuleModel    string
	affinityRules        []setting.AffinityRule
	affinityRevision     uint64
	affinityRuleUsed     bool
	trafficPolicy        *traffic.Policy
	trafficRule          *traffic.Rule
}

func newRelayFlow(ctx context.Context, w http.ResponseWriter, req relayRequest, inbound dto.InboundFormat, mode string) *relayFlow {
	previousCheck := req.channelCheck
	requestProtocol := req.protocol
	if mode == "responses" {
		requestProtocol = "Responses"
	}
	req.channelCheck = func(ch *model.Channel, group string) (bool, error) {
		if !ch.AllowsRequestProtocol(requestProtocol) {
			return false, nil
		}
		if previousCheck != nil {
			return previousCheck(ch, group)
		}
		return true, nil
	}
	middleware.SetRequestStage(ctx, "routing")
	if observation := middleware.RequestObservation(ctx); observation != nil {
		observation.Entry.UserID, observation.Entry.TokenID, observation.Entry.TokenName = req.userID, req.tokenID, req.tokenName
		observation.Entry.Model, observation.Entry.RequestedModel, observation.Entry.Protocol = req.modelName, req.requestedModel, req.protocol
		observation.Entry.CallType = mode
		observation.Entry.RequestMode = "nonstream"
		if req.stream {
			observation.Entry.RequestMode = "stream"
		}
	}
	var cancel context.CancelFunc
	if setting.IsCommercialMode() {
		ctx, cancel = context.WithTimeout(ctx, 60*time.Second)
	}
	if inbound == "" {
		inbound = dto.InboundOpenAI
	}
	sw := newStatusWriter(w)
	sw.onResponseComplete = func() { middleware.MarkResponseCompleted(ctx) }
	flow := &relayFlow{
		trafficPolicy: traffic.Snapshot(),
		ctx:           ctx, w: sw, sw: sw, req: req, inbound: inbound, mode: mode,
		startTime:      time.Now(),
		cancel:         cancel,
		tried:          map[int64]bool{},
		affinityKeyIdx: -1,
		span: metric.BeginRequest(metric.RequestMeta{
			RequestID: middleware.CtxRequestIDValue(ctx),
			UserID:    req.userID,
			TokenID:   req.tokenID,
			Model:     req.modelName,
			Group:     req.group,
			Stream:    req.stream,
			Mode:      mode,
		}),
	}
	// Auto-group mode starts at the first configured group. Admission may
	// advance the cursor before pre-charge; settlement uses the serving group.
	if req.group == common.AutoGroup && len(req.autoGroups) > 0 {
		flow.currentGroup = req.autoGroups[0]
		flow.groupIdx = 0
	} else {
		flow.currentGroup = req.group
	}
	return flow
}

// finish closes the request-level metric span. Install it with defer
// right after newRelayFlow.
func (f *relayFlow) finish() {
	if (f.mode == "chat" || f.mode == "gemini") && f.req.stream && f.lastErr != nil &&
		f.sw.wrote && f.sw.status >= 200 && f.sw.status < 300 && !f.sw.responseCompleted &&
		!f.sw.responseErrorSent && f.sw.writeError == nil && !errors.Is(f.ctx.Err(), context.Canceled) &&
		strings.HasPrefix(f.sw.Header().Get("Content-Type"), "text/event-stream") {
		f.sw.RecordResponseError()
		if err := relay.WriteChatStreamError(f.w, f.inbound); err != nil {
			log.Printf("stream error notification could not be delivered")
		}
	}
	for _, cancel := range f.upstreamCancels {
		cancel()
	}
	if f.cancel != nil {
		defer f.cancel()
	}
	if f.span == nil {
		return
	}
	status := f.sw.status
	if !f.sw.wrote {
		status = 0 // nothing written — internal error / panic path
	}
	f.span.EndRequest(status)
}

// errorOut writes a gateway error in the inbound format.
func (f *relayFlow) errorOut(status int, errType, code, message string) {
	dto.WriteRelayError(f.w, status, f.inbound, errType, code, message)
}

// pick returns the next untried channel for the request model. In auto-group
// mode, when the current group is exhausted the walk advances to the next
// group in the token's auto-group sequence (cheapest-first, degrade to
// pricier on failure). It also populates affinityPreferred for metrics and
// noteAffinity.
type relaySkipKey struct {
	model, group string
	stage        model.RoutingStage
	channel      int64
}

func (f *relayFlow) skipUnsent(id int64) {
	if f.stageSkipped == nil {
		f.stageSkipped = map[relaySkipKey]bool{}
	}
	f.stageSkipped[relaySkipKey{f.req.modelName, f.currentGroup, f.routingStage, id}] = true
}

func (f *relayFlow) pick() (*model.Channel, error) {
	finishDecision := middleware.BeginRoutingDecision(f.ctx)
	ch, err := f.pickChannel()
	finishDecision(ch != nil && ch.RuntimeRoute != nil)
	return ch, err
}

func (f *relayFlow) pickChannel() (*model.Channel, error) {
	groups := []string{f.req.group}
	if f.req.group == common.AutoGroup {
		groups = f.req.autoGroups
	}
	strictGroupRouting, err := model.AnyGroupRequiresScored(groups)
	if err != nil {
		return nil, err
	}
	for {
		groupPolicy, policyErr := model.GetRoutingGroupPolicy(f.currentGroup)
		if policyErr != nil {
			return nil, policyErr
		}
		scoredMode := setting.IsCommercialMode() || groupPolicy.RequireScored
		f.trafficRule = nil
		if !scoredMode && f.trafficPolicy != nil {
			f.trafficRule = f.trafficPolicy.Lookup(f.currentGroup, f.req.modelName)
		}
		f.recordAffinityReadiness()
		preferred, hashKey := int64(0), ""
		if f.affinityEligible() {
			switch setting.RoutingAffinityMode() {
			case setting.AffinityModeHash:
				hashKey = f.affinityHashKey()
			default:
				// Rule-driven affinity takes precedence when a rule matched.
				// Resolved once per request; on later pick() calls (retries)
				// the cached meta is reused so the bound channel stays the
				// preferred one until it is tried or cooling down.
				f.resolveRuleAffinity()
				if f.affinityRuleUsed && f.affinityMeta.ChannelID > 0 {
					id := f.affinityMeta.ChannelID
					if !f.tried[id] && !model.ChannelCoolingDown(id) {
						preferred = id
					} else if f.affinityMeta.SessionMode == setting.AffinitySessionStrict {
						return nil, f.strictUnavailable()
					}
				} else if !f.affinityRuleResolved || !f.affinityRuleUsed {
					id, ok := model.AffinityChannel(f.affinityKey())
					if ok && !f.tried[id] && !model.ChannelCoolingDown(id) {
						preferred = id
					}
				}
			}
		}
		var (
			ch  *model.Channel
			err error
		)
		excluded := make(map[int64]bool, len(f.tried)+len(f.stageSkipped))
		for id, tried := range f.tried {
			excluded[id] = tried
		}
		for key := range f.stageSkipped {
			if key.model == f.req.modelName && key.group == f.currentGroup && key.stage == f.routingStage {
				excluded[key.channel] = true
			}
		}
		if scoredMode || f.routingStage == model.RoutingOrdinaryFallback {
			ch, err = model.GetScoredChannelStage(f.routingStage, f.currentGroup, f.req.modelName, excluded, preferred, hashKey, model.RoutingTextMode(f.mode), f.req.channelCheck, f.upstreamProfile())
		} else {
			ch, err = model.GetSatisfiedChannelTraffic(f.currentGroup, f.req.modelName, excluded, preferred, hashKey, f.trafficRule, f.upstreamProfile())
		}
		if ch != nil {
			f.recordProtectedSkips(ch.RuntimeSkipped)
		}
		var protected *model.ProtectedChannelsError
		if errors.As(err, &protected) {
			f.recordProtectedSkips(protected.Channels)
		}
		if err == nil {
			if f.req.channelCheck != nil {
				allowed, checkErr := f.req.channelCheck(ch, f.currentGroup)
				if checkErr != nil {
					return nil, checkErr
				}
				if !allowed {
					f.skipUnsent(ch.ID)
					continue
				}
			}
			f.affinityPreferred = 0
			if preferred != 0 && ch.ID == preferred {
				f.affinityPreferred = ch.ID
			}
			if !f.affinityCounted && f.affinityEligible() && f.affinityMeta.SessionMode != setting.AffinitySessionOff && setting.RoutingAffinityMode() != setting.AffinityModeHash {
				f.affinityCounted = true
				if preferred != 0 && ch.ID == preferred {
					metric.RecordAffinity(metric.AffinityHit)
				} else {
					metric.RecordAffinity(metric.AffinityMiss)
				}
			}
			// Strict session mode: the bound channel was required. If a
			// different channel was selected (the bound one is unavailable,
			// cooling, in a lower priority tier or already tried) the request
			// fails instead of silently switching upstreams.
			if f.affinityEligible() && f.affinityRuleUsed && f.affinityMeta.SessionMode == setting.AffinitySessionStrict &&
				f.affinityMeta.ChannelID > 0 && ch.ID != f.affinityMeta.ChannelID {
				return nil, f.strictUnavailable()
			}
			return ch, nil
		}
		if !errors.Is(err, model.ErrNoChannel) {
			return nil, err
		}
		// Strict affinity: no channel was selected at all. In prefer mode this
		// falls through to the auto-group / smart-model walk; in strict mode
		// the bound channel is required and its absence is a hard failure.
		if f.affinityEligible() && f.affinityRuleUsed && f.affinityMeta.SessionMode == setting.AffinitySessionStrict &&
			f.affinityMeta.ChannelID > 0 {
			// The same bound channel may be a platform fallback, but strict
			// sessions must not override protection via ordinary fallback.
			if scoredMode && f.routingStage == model.RoutingNormal {
				f.routingStage, f.stageSkipped = model.RoutingPlatformFallback, nil
				continue
			}
			return nil, f.strictUnavailable()
		}
		// Current group exhausted: advance to the next auto group, if any.
		if f.req.group != common.AutoGroup || f.groupIdx >= len(f.req.autoGroups)-1 {
			if f.routingStage < model.RoutingOrdinaryFallback {
				f.routingStage++
				if !setting.IsCommercialMode() && !strictGroupRouting {
					f.routingStage = model.RoutingOrdinaryFallback
				}
				f.stageSkipped = nil
				f.groupIdx, f.currentGroup = 0, f.req.group
				if f.req.group == common.AutoGroup && len(f.req.autoGroups) > 0 {
					f.currentGroup = f.req.autoGroups[0]
				}
				continue
			}
			if f.nextSmartModel() {
				continue
			}
			return nil, model.ErrNoChannel
		}
		f.groupIdx++
		f.currentGroup = f.req.autoGroups[f.groupIdx]
	}
}

// recordAffinityReadiness distinguishes rules that were skipped by global
// prerequisites from rules that were evaluated and did not match.
func (f *relayFlow) recordAffinityReadiness() {
	if f.affinityReadinessCounted {
		return
	}
	f.affinityReadinessCounted = true
	if f.trafficRule != nil {
		service.RecordAffinityBypass(service.AffinityBypassTraffic)
		return
	}
	rules, _ := setting.AffinityRulesSnapshot()
	if len(rules) == 0 {
		return
	}
	switch {
	case !setting.RoutingAffinityEnabled():
		service.RecordAffinityBypass(service.AffinityBypassDisabled)
	case f.req.tokenID <= 0:
		service.RecordAffinityBypass(service.AffinityBypassMissingToken)
	case setting.RoutingAffinityMode() == setting.AffinityModeHash:
		service.RecordAffinityBypass(service.AffinityBypassHashMode)
	}
}

func (f *relayFlow) strictUnavailable() error {
	if !f.sw.wrote {
		f.errorOut(http.StatusServiceUnavailable, "server_error", "strict_affinity_unavailable", "the affinity-bound channel is unavailable in strict mode")
	}
	return model.ErrStrictAffinity
}

// resolveRuleAffinity evaluates the configured routing_affinity_rules once
// per request and caches the result on the flow. Subsequent calls (retries)
// reuse the cached meta so the preferred channel stays stable within one
// request. When a rule matched, affinityRuleUsed is set and the legacy
// TokenID-based stickiness is skipped.
func (f *relayFlow) resolveRuleAffinity() {
	if f.affinityRuleResolved && f.affinityRuleGroup == f.currentGroup && f.affinityRuleModel == f.req.modelName {
		return
	}
	if !f.affinityRuleResolved {
		f.affinityRules, f.affinityRevision = setting.AffinityRulesSnapshot()
	}
	f.affinityRuleResolved = true
	f.affinityRuleGroup, f.affinityRuleModel = f.currentGroup, f.req.modelName
	meta := service.ResolveAffinityWithRules(service.AffinityRequest{
		ModelName:   f.req.modelName,
		RequestPath: f.req.requestPath,
		UserAgent:   f.req.userAgent,
		Header:      f.req.header,
		Body:        f.req.body,
		UsingGroup:  f.currentGroup,
		TokenID:     f.req.tokenID,
	}, f.affinityRules, f.affinityRevision)
	f.affinityMeta = meta
	f.affinityRuleUsed = meta.Matched
}

// affinityKey returns the sticky-affinity scope of the request: the token,
// model, group and optional prefix scope. The group is part of the key so the
// auto-group walk keeps a preference inside its own group.
func (f *relayFlow) affinityKey() model.AffinityKey {
	return model.AffinityKey{
		TokenID: f.req.tokenID,
		Model:   f.req.modelName,
		Group:   f.currentGroup,
		Prefix:  f.affinityPrefix(),
	}
}

// affinityPrefix returns the prompt-prefix scope or "" when prefix-cache
// affinity is disabled, so the key degrades to channel-level stickiness.
func (f *relayFlow) affinityPrefix() string {
	if !setting.RoutingAffinityPrefixCacheEnabled() {
		return ""
	}
	return f.req.prefixHash
}

// affinityHashKey builds the deterministic hash key for rendezvous mode.
func (f *relayFlow) affinityHashKey() string {
	k := f.affinityKey()
	return fmt.Sprintf("%d|%s|%s|%s", k.TokenID, k.Model, k.Group, k.Prefix)
}

// affinityEligible reports whether sticky routing applies to this request.
func (f *relayFlow) affinityEligible() bool {
	return f.trafficRule == nil && f.req.tokenID > 0 && setting.RoutingAffinityEnabled()
}

// settleGroup returns the group the settlement should bill through: the
// current group of the successful attempt (auto-group aware).
func (f *relayFlow) settleGroup() string {
	return f.currentGroup
}

// begin marks a channel as attempted BEFORE the attempt runs: the settle
// inside the attempt reads the trail, so the current channel must already
// be on it.
func (f *relayFlow) begin(ch *model.Channel) {
	f.protection = relayProtection{}
	f.sw.billingFacts = common.ResponseBillingFacts{}
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		observation.Entry.ChannelID = ch.ID
		observation.Entry.RoutingFallback = f.modelFallback || len(f.trail) > 0 || ch.RuntimeStage != model.RoutingNormal
		observation.Outcome = 0
		observation.Entry.FailureStage, observation.Entry.ErrorCode, observation.Entry.ErrorMessage = "", "", ""
	}
	model.BeginRoutingAttempt(ch.RuntimeRoute)
	if meta, found, err := model.GetModelMeta(f.req.modelName); err == nil && found {
		f.vendor = meta.Vendor
	} else {
		f.vendor = ""
	}
	if ch.Vendor != "" {
		f.vendor = ch.Vendor
	}
	common.SetRelayRouteHeaders(f.w.Header(), f.req.modelName, f.vendor, f.modelFallback || len(f.trail) > 0 || ch.RuntimeStage != model.RoutingNormal)
	f.skipUnsent(ch.ID)
	f.trail = append(f.trail, strconv.FormatInt(ch.ID, 10))
	f.lastChannelID = ch.ID
}

// selectKey picks the upstream key for one attempt, honoring a remembered
// key-level affinity so prefix-cache traffic stays on the same account. The
// chosen index is recorded for noteAffinity to persist on success.
func (f *relayFlow) selectKey(ch *model.Channel) (string, int) {
	key, index := f.selectRawKey(ch)
	key, index = ch.ProtectedKey(key, index)
	f.affinityKeyIdx = index
	return key, index
}

func (f *relayFlow) selectRawKey(ch *model.Channel) (string, int) {
	f.affinityKeyIdx = -1
	if f.affinityEligible() && f.affinityRuleUsed {
		m := f.affinityMeta
		if m.Found && m.ChannelID == ch.ID && m.KeyIndex >= 0 && m.EndpointGeneration == model.ChannelEndpointGeneration(ch) {
			if key, ok := ch.KeyAt(m.KeyIndex); ok {
				f.affinityKeyIdx = m.KeyIndex
				return key, m.KeyIndex
			}
		}
	} else if f.affinityEligible() {
		if idx, ok := model.AffinityKeyIndex(f.affinityKey()); ok {
			if aid, ok := model.AffinityChannel(f.affinityKey()); ok && aid == ch.ID {
				if key, ok := ch.KeyAt(idx); ok {
					f.affinityKeyIdx = idx
					return key, idx
				}
			}
		}
	}
	key, idx := ch.SelectKey()
	f.affinityKeyIdx = idx
	return key, idx
}

// noteAffinity updates the sticky preference after an attempt. Only a
// successful attempt is remembered; a retryable failure of the remembered
// channel clears it so the next request does not keep hitting a broken
// upstream first. 4xx (client error) is intentionally a no-op.
//
// When rule-driven affinity is active for this request (affinityRuleUsed),
// the record/clear goes to the rule cache (service.RecordRuleAffinity /
// ClearRuleAffinity) instead of the legacy TokenID-keyed store. The cooldown
// is shared so a failed channel is suppressed for both paths.
func (f *relayFlow) noteAffinity(ch *model.Channel, outcome attemptOutcome) {
	if ch.RuntimeStage == model.RoutingOrdinaryFallback && outcome == attemptSuccess {
		return
	}
	if !f.affinityEligible() {
		return
	}
	if f.affinityRuleUsed {
		f.noteRuleAffinity(ch, outcome)
		return
	}
	key := f.affinityKey()
	switch outcome {
	case attemptSuccess:
		keyIdx := -1
		if ch.IsMultiKey() {
			keyIdx = f.affinityKeyIdx
		}
		ttl := setting.RoutingAffinityTTL()
		if setting.IsCommercialMode() {
			ttl = min(ttl, 10*time.Minute)
		}
		model.RememberAffinity(key, ch.ID, keyIdx, ttl)
		metric.RecordAffinity(metric.AffinityWrite)
		if f.affinityFailed {
			metric.RecordAffinity(metric.AffinityFallbackSuccess)
		}
	case attemptUpstreamError:
		wasPreferred := f.affinityPreferred == ch.ID
		model.ForgetAffinityIf(key, ch.ID)
		metric.RecordAffinity(metric.AffinityClear)
		if wasPreferred {
			f.affinityFailed = true
			metric.RecordAffinity(metric.AffinityPreferredFailed)
			model.CoolDownChannel(ch.ID, setting.RoutingAffinityCooldown())
		}
	}
}

// noteRuleAffinity is noteAffinity's rule-driven counterpart. On success it
// records the serving channel (following SwitchOnSuccess: the channel that
// actually served the request, which is the one passed in). On a retryable
// failure of the bound channel it evicts the cache entry and cools the
// channel down so the next request does not lead with a broken upstream.
func (f *relayFlow) noteRuleAffinity(ch *model.Channel, outcome attemptOutcome) {
	switch outcome {
	case attemptSuccess:
		generation := ""
		if ch.IsMultiKey() {
			generation = model.ChannelEndpointGeneration(ch)
		}
		if service.RecordRuleAffinityKey(f.affinityMeta, ch.ID, f.affinityKeyIdx, generation) {
			metric.RecordAffinity(metric.AffinityWrite)
		}
		if f.affinityFailed {
			metric.RecordAffinity(metric.AffinityFallbackSuccess)
		}
	case attemptUpstreamError:
		wasPreferred := f.affinityPreferred == ch.ID
		if wasPreferred {
			if f.affinityMeta.SessionMode != setting.AffinitySessionStrict && service.ClearRuleAffinity(&f.affinityMeta) {
				metric.RecordAffinity(metric.AffinityClear)
			}
			f.affinityFailed = true
			metric.RecordAffinity(metric.AffinityPreferredFailed)
			model.CoolDownChannel(ch.ID, setting.RoutingAffinityCooldown())
		}
	}
}

// applyOutcome keeps the outcome bookkeeping of a finished attempt.
func (f *relayFlow) applyOutcome(res attemptResult) {
	if errors.Is(res.cause, upstream.ErrBlocked) {
		return
	}
	switch res.outcome {
	case attemptUnsupported:
		f.unsupported++
	case attemptUpstreamError, attemptUncertain:
		f.lastErr = res.cause
	default:
	}
}

// exhausted writes the terminal error when every candidate failed. When
// every channel was merely unsupported the request itself is invalid for
// the model's channels (400 rather than 502). Once any part of the client
// response has been committed no JSON response can replace it. finish emits
// a protocol stream error when possible, without retrying committed content.
func (f *relayFlow) exhausted() {
	if f.sw.wrote {
		if f.lastErr != nil {
			log.Printf("relay stopped after the response was committed: %v", f.lastErr)
		}
		return
	}
	if len(f.trail) == 0 {
		if len(f.protectedSkips) > 0 {
			middleware.SetRequestFailure(f.ctx, "routing", "upstream_resources_protected", "Eligible upstream resources are temporarily protected.")
			f.errorOut(http.StatusServiceUnavailable, "server_error", "upstream_resources_protected", "Eligible upstream resources are temporarily protected.")
			return
		}
		groups := f.req.group
		if f.req.group == common.AutoGroup {
			groups = strings.Join(f.req.autoGroups, ",")
		}
		f.errorOut(http.StatusServiceUnavailable, "server_error", "no_available_channel",
			"no available channel for model "+f.req.modelName+" in group "+groups)
		return
	}
	if f.unsupported == len(f.trail) {
		f.errorOut(http.StatusBadRequest, "invalid_request_error", "unsupported_mode",
			fmt.Sprintf("no channel for model %s serves this API (channels tried: %s)",
				f.req.modelName, strings.Join(f.trail, "->")))
		return
	}
	if errors.Is(f.lastErr, upstream.ErrBlocked) {
		f.errorOut(http.StatusServiceUnavailable, "server_error", "upstream_resources_protected", "Upstream resources are temporarily protected.")
		return
	}
	if f.upstreamTerminal() {
		return
	}
	if f.budgetStop {
		const code = "retry_budget_exhausted"
		message := fmt.Sprintf("Retry budget exhausted after %d upstream send(s).", f.sent)
		middleware.SetRequestFailure(f.ctx, "upstream", code, message)
		f.errorOut(http.StatusBadGateway, "server_error", code, message)
		return
	}
	f.errorOut(http.StatusBadGateway, "server_error", "upstream_unavailable",
		fmt.Sprintf("all %d channel attempt(s) failed for model %s (channels: %s): %v",
			len(f.trail), f.req.modelName, strings.Join(f.trail, "->"), f.lastErr))
}

func (f *relayFlow) trailString() string { return strings.Join(f.trail, "->") }

// refundUnlessSettled returns the pre-payment when the request never
// reached settlement (failure, 4xx passthrough, panic path). Install it
// with defer right after the pre-charge. It also logs a failed-request
// entry (Status=2, Quota=0) so the service-quality and error-rate
// analytics reflect real failures.
func (f *relayFlow) refundUnlessSettled() {
	if f.settled {
		return
	}
	if err := relay.RefundPreConsumedQuota(f.req.tokenID, f.req.userID, f.req.tokenUnlimited, f.preQuota, f.req.quotaReservationID); err != nil {
		log.Printf("refund after failed relay failed: %v", err)
	} else {
		log.Printf("relay for model %s failed on channels [%s], refunded %d quota",
			f.req.modelName, f.trailString(), f.preQuota)
	}
	// Persist attempted failures alongside their reservation. The outer request
	// observer separately records admission failures without a channel or charge.
	if len(f.trail) > 0 {
		status := 2
		if errors.Is(f.ctx.Err(), context.Canceled) {
			status = 3
		}
		if err := model.InsertFailedLog(&model.Log{
			Status:             status,
			QuotaReservationID: f.req.quotaReservationID,
			UserID:             f.req.userID,
			TokenID:            f.req.tokenID,
			TokenName:          f.req.tokenName,
			ChannelID:          f.lastChannelID,
			Model:              f.req.modelName,
			RequestedModel:     f.req.requestedModel,
			Protocol:           f.req.protocol,
			UsedChannels:       f.trailString(),
			DurationMs:         time.Since(f.startTime).Milliseconds(),
			RequestID:          middleware.CtxRequestIDValue(f.ctx),
		}); err != nil {
			log.Printf("failed relay log persistence failed: %v", err)
		}
	}
}

// upstreamCall is one fully described upstream request. The key is
// selected once per attempt by the caller (round-robin channels advance
// their cursor on every selection); contentType is set before the adaptor
// signs/prepares headers so signatures cover it (AWS SigV4 canonical
// headers). ctx, when non-nil, overrides the flow context so a streaming
// mode can detach the upstream from the client's request lifetime (P3.1
// image stream: the gateway must drain the upstream to EOF even after the
// client is gone, so the completed-event count — and thus the bill —
// reflects what the upstream actually delivered).
type upstreamCall struct {
	method      string
	url         string
	contentType string
	body        []byte
	key         string
	keyIdx      int
	// sideEffect marks a call whose repeated execution is unsafe (task
	// submit, image generation). A transport error after the request was
	// sent cannot prove the upstream did not execute it, so such a call is
	// classified as attemptUncertain and is never auto-retried across
	// channels.
	sideEffect bool
	ctx        context.Context
}

// callUpstream executes the request and applies the shared error policy:
// 4xx is passed through to the client (with the error envelope converted to
// the inbound format and broken keys auto-disabled), 5xx is retryable. A
// non-nil attemptResult means the attempt is over (nothing else may read
// the response); a nil result hands the open response to the caller, who
// owns closing it.
func (f *relayFlow) upstreamProfile() upstream.Profile {
	protocol := f.req.protocol
	if f.mode == "responses" {
		protocol = "Responses"
	}
	return upstream.Profile{Capability: f.mode, Stream: f.req.stream, Protocol: protocol}
}

func (f *relayFlow) callUpstream(ch *model.Channel, adaptor interface {
	PrepareRequest(*http.Request, string, []byte) error
}, call upstreamCall) (*http.Response, *attemptResult) {
	lease, trafficErr := channelguard.Default.Acquire(ch.ID, model.UpstreamEndpointGeneration(ch), ch.TrafficPolicy)
	if trafficErr != nil {
		f.skipUnsent(ch.ID)
		return nil, &attemptResult{outcome: attemptUnsupported, cause: trafficErr}
	}
	trafficStarted := false
	defer func() {
		if !trafficStarted {
			lease.Release()
		}
	}()
	ctx := f.ctx
	if call.ctx != nil {
		ctx = call.ctx
		if setting.IsCommercialMode() {
			if deadline, ok := f.ctx.Deadline(); ok {
				var cancel context.CancelFunc
				ctx, cancel = context.WithDeadline(ctx, deadline)
				f.upstreamCancels = append(f.upstreamCancels, cancel)
			}
		}
	}
	call, rewriteErr := resourceUpstreamCall(ch, f.req.modelName, call)
	if rewriteErr != nil {
		return nil, &attemptResult{outcome: attemptUpstreamError, cause: rewriteErr}
	}
	req, err := http.NewRequestWithContext(ctx, call.method, call.url, bytes.NewReader(call.body))
	if err != nil {
		return nil, &attemptResult{outcome: attemptUpstreamError,
			cause: fmt.Errorf("channel %d: build request: %v", ch.ID, err)}
	}
	if call.contentType == "" {
		call.contentType = "application/json"
	}
	req.Header.Set("Content-Type", call.contentType)
	req.ContentLength = int64(len(call.body))

	if err := adaptor.PrepareRequest(req, call.key, call.body); err != nil {
		return nil, &attemptResult{outcome: attemptUpstreamError,
			cause: fmt.Errorf("channel %d: prepare request: %v", ch.ID, err)}
	}

	protected, admissionErr := model.CaptureChannelAttempt(ctx, ch, f.currentGroup, f.req.modelName, call.key, f.upstreamProfile(), upstream.CurrentPolicy(), f.req.channelCheck)
	if admissionErr != nil {
		if errors.Is(admissionErr, upstream.ErrBlocked) {
			// An unsent protection rejection only excludes this routing stage.
			f.skipUnsent(ch.ID)
			f.recordProtectedSkips([]int64{ch.ID})
			if f.lastErr == nil {
				f.lastErr = admissionErr
			}
			return nil, &attemptResult{outcome: attemptUnsupported, cause: admissionErr}
		}
		f.errorOut(http.StatusServiceUnavailable, "server_error", "upstream_health_unavailable", "Resource health could not be checked.")
		return nil, &attemptResult{outcome: attemptClientError, cause: admissionErr}
	}
	if f.req.quotaReservationID != "" {
		if err := model.CheckSettlementRecoveryStorage(); err != nil {
			f.errorOut(http.StatusServiceUnavailable, "server_error", "billing_recovery_unavailable", "Billing recovery storage is unavailable. No upstream request was sent.")
			return nil, &attemptResult{outcome: attemptClientError, cause: err}
		}
		if err := model.MarkQuotaExecutionStarted(ctx, f.req.userID, f.req.tokenID, f.req.quotaReservationID, middleware.CtxRequestIDValue(f.ctx)); err != nil {
			f.errorOut(http.StatusServiceUnavailable, "server_error", "billing_execution_unavailable", "The billing execution receipt could not be saved. No upstream request was sent.")
			return nil, &attemptResult{outcome: attemptClientError, cause: err}
		}
	}
	f.protection.attempt, f.protection.sent, f.protection.unsafe = protected, true, call.sideEffect
	f.tried[ch.ID] = true
	f.sent++
	if ch.RuntimeRoute != nil {
		ch.RuntimeRoute.Sent = true
	}
	f.protection.hardFailure = service.BeginHardFailureAttempt(ch, f.req.modelName)
	f.attempt.MarkSent()
	f.captureRoutingTrace(ch, true, "", 0)
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		observation.Entry.UpstreamAttempts++
		observation.Entry.RequestGroup = f.currentGroup
		observation.Entry.LocalResourceInstanceID = 0
		if ch.RuntimeLocalResource != nil {
			observation.Entry.LocalResourceInstanceID = ch.RuntimeLocalResource.ID
		}
		observation.Stage = "upstream"
	}
	trafficStarted = true
	resp, err := lease.Do(channel.HTTPClient(adaptor, upstreamHTTPClient), req)
	if err != nil {
		if f.ctx.Err() == nil {
			f.protection.verdict = upstream.Verdict{Class: "transport_failure", Scope: "interface", Retry: true}
		}
		if call.sideEffect {
			return nil, &attemptResult{outcome: attemptUncertain,
				cause: fmt.Errorf("channel %d: send result uncertain: %v", ch.ID, err)}
		}
		return nil, &attemptResult{outcome: attemptUpstreamError,
			cause: fmt.Errorf("channel %d unreachable: %v", ch.ID, err)}
	}
	f.protection.status = resp.StatusCode
	// Record TTFT (time from attempt start to response headers) and the
	// upstream request-id so a slow channel is identifiable end-to-end.
	if f.attempt != nil {
		f.attempt.RecordHeaders(upstreamRequestID(resp))
		if observation := middleware.RequestObservation(f.ctx); observation != nil {
			observation.Entry.UpstreamRequestID = f.attempt.ProviderRequestID()
		}
	}
	if resp.StatusCode >= http.StatusBadRequest {
		middleware.SetRequestFailure(f.ctx, "upstream", fmt.Sprintf("upstream_http_%d", resp.StatusCode), "The upstream returned an HTTP error.")
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		policy := upstream.CurrentPolicy()
		f.protection.verdict = upstream.HTTP(resp.StatusCode, body, resp.Header.Get("Retry-After"), policy)
		if f.protection.verdict.Retry && policy.Retry && !call.sideEffect {
			return nil, &attemptResult{outcome: attemptUpstreamError, statusCode: resp.StatusCode, cause: fmt.Errorf("upstream %s (%d)", f.protection.verdict.Class, resp.StatusCode)}
		}
		if resp.StatusCode < http.StatusInternalServerError {
			// Non-retryable errors retain the provider envelope. Credential
			// isolation is recorded separately without changing channel abilities.
			dto.WriteUpstreamError(f.w, resp.StatusCode, f.inbound, body, resp.Header.Get("Content-Type"))
			return nil, &attemptResult{outcome: attemptClientError, statusCode: resp.StatusCode}
		}
		return nil, &attemptResult{outcome: attemptUpstreamError, statusCode: resp.StatusCode,
			cause: fmt.Errorf("channel %d returned %d", ch.ID, resp.StatusCode)}
	}
	return resp, nil
}

// runChannels iterates candidate channels, running attempt per channel,
// until one terminates the request (success or client error). The loop
// enforces the total attempt budget (RetryTimes+1), a client-cancel guard
// and a response-committed safety boundary. Unsupported skips do not
// consume the attempt budget.
func (f *relayFlow) beginMetricAttempt(ch *model.Channel) {
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		observation.Entry.UpstreamRequestID = ""
	}
	f.attempt = f.span.BeginAttempt(ch.ID)
	f.w.Header().Set("X-StarHub-Affinity-Instance", service.AffinityInstance())
	affinity := "disabled"
	if f.affinityEligible() && f.affinityMeta.SessionMode != setting.AffinitySessionOff {
		affinity = "miss"
		if f.affinityPreferred == ch.ID {
			affinity = "hit"
			service.RecordAffinitySelection(f.affinityRuleUsed)
		}
	}
	key := fmt.Sprintf("%d:%s", ch.ID, f.req.modelName)
	if ch.RuntimeRoute != nil {
		key = model.RoutingResourceKey(ch.RuntimeRoute.Item)
	}
	f.attempt.SetRouteMetadata(metric.AttemptMetadata{ResourceKey: key, Generation: model.ChannelEndpointGeneration(ch), Protocol: f.req.protocol, Capability: f.mode, RequestedCapabilities: f.req.requestedCapabilities, Group: f.currentGroup, Affinity: affinity})
	f.routingTrace = nil
	f.captureRoutingTrace(ch, false, "", 0)
}

func (f *relayFlow) captureRoutingTrace(ch *model.Channel, sent bool, outcome string, status int) {
	if f.attempt == nil {
		return
	}
	if ch.RuntimeRoute != nil {
		f.attempt.SetID(ch.RuntimeRoute.AttemptID)
	}
	trace := model.CaptureRoutingTrace(ch, f.req.modelName, f.currentGroup, f.attempt.ID())
	first := f.routingTrace == nil
	if !first {
		trace.StartedAt = f.routingTrace.StartedAt
	}
	trace.Sent = sent
	trace.Outcome = outcome
	trace.Status = status
	if outcome != "" {
		trace.EndedAt = time.Now().UnixMilli()
	}
	raw, _ := json.Marshal(trace)
	f.attempt.SetRoutingTrace(raw)
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		if first {
			observation.RoutingAttempts = append(observation.RoutingAttempts, trace)
		} else {
			observation.RoutingAttempts[len(observation.RoutingAttempts)-1] = trace
		}
	}
	f.routingTrace = &trace
}

func (f *relayFlow) runChannels(attempt func(ch *model.Channel) attemptResult) {
	if f.req.chainAdmission != nil {
		if err := f.req.chainAdmission(); err != nil {
			status, code, message := http.StatusInternalServerError, "routing_chain_admission_failed", "failed to admit the routing chain"
			if errors.Is(err, model.ErrRoutingChainConflict) {
				status, code, message = http.StatusConflict, "routing_chain_conflict", err.Error()
			}
			if errors.Is(err, model.ErrRoutingChainExpired) {
				status, code, message = http.StatusBadRequest, "routing_chain_expired", err.Error()
			}
			if errors.Is(err, model.ErrRoutingChainLimit) {
				status, code, message = http.StatusTooManyRequests, "routing_chain_limit", err.Error()
			}
			f.errorOut(status, "server_error", code, message)
			return
		}
	}
loop:
	for {
		if f.ctx.Err() != nil || f.sw.wrote {
			break
		}
		ch, err := f.pick()
		if err != nil {
			// ErrStrictAffinity is surfaced by pick() after it writes the
			// 503 response; the loop must stop without exhausting() writing
			// a second, conflicting error envelope.
			if errors.Is(err, model.ErrStrictAffinity) {
				return
			}
			break
		}
		policy := upstream.CurrentPolicy()
		if f.sent > 0 && (f.sent >= policy.MaxAttempts || time.Since(f.startTime) >= time.Duration(policy.RetryWindow)*time.Second) {
			f.budgetStop = true
			break
		}
		f.begin(ch)
		f.beginMetricAttempt(ch)
		f.sw.firstContent = f.attempt.RecordFirstToken
		res := attempt(ch)
		if observation := middleware.RequestObservation(f.ctx); observation != nil {
			observation.Entry.FirstContentMS = nil
			if first, known := f.attempt.FirstContentTime(); f.req.stream && known && !observation.StartedAt.IsZero() && !first.Before(observation.StartedAt) {
				elapsed := max(int64(1), first.Sub(observation.StartedAt).Milliseconds())
				observation.Entry.FirstContentMS = &elapsed
			}
			if res.outcome == attemptSuccess {
				if observation.Outcome == 0 {
					observation.Outcome = 1
					if observation.ClientDisconnected {
						observation.Outcome = 3
					}
				}
			} else {
				if observation.Outcome != 3 {
					if observation.Outcome == 0 && !observation.ResponseCompleted &&
						(observation.ClientDisconnected || errors.Is(f.ctx.Err(), context.Canceled)) {
						observation.Outcome = 3
					} else {
						observation.Outcome = 2
					}
				}
				if observation.Entry.ErrorCode == "" && res.outcome != attemptClientError {
					middleware.SetRequestFailure(f.ctx, observation.Stage, "upstream_failed", "The upstream attempt did not complete.")
				}
			}
		}
		retryAllowed, retryReason := f.observeUpstream(res)
		if ch.RuntimeRoute != nil {
			class := "unknown"
			switch {
			case f.protection.verdict.Class == "success":
				class = "success"
			case f.protection.verdict.Class == "credential_rejected":
				class = "credential_error"
			case f.protection.verdict.Class == "model_unavailable":
				class = "model_not_found"
			case f.attempt.ResourceResult() == metric.ResourceFailure:
				class = "upstream_unavailable"
			case res.statusCode == 408 || res.statusCode == 504:
				class = "upstream_timeout"
			case res.statusCode >= 500:
				class = "upstream_unavailable"
			case res.statusCode == 429:
				class = "rate_limited"
			case res.outcome == attemptClientError:
				class = "customer_error"
			}
			if f.ctx.Err() != nil && class != "success" {
				class = "cancelled"
			}
			if err := model.EndRoutingAttempt(ch.RuntimeRoute, middleware.CtxRequestIDValue(f.ctx), class, res.statusCode, time.Now()); err != nil {
				log.Printf("routing event persistence failed: %v", err)
			}
		}
		if ch.RuntimeRoute != nil && f.protection.sent && f.protection.verdict.Scope != "" {
			if err := model.RecordRoutingOutcome(ch.RuntimeRoute, false, f.protection.status, 0, time.Now()); err != nil {
				log.Printf("routing failure persistence failed: %v", err)
			}
		}
		if ch.RuntimeStage == model.RoutingOrdinaryFallback && f.protection.sent && f.protection.verdict.Class == "success" {
			if err := model.RecoverFallbackRouting(ch.RuntimeRoute, f.protection.attempt, middleware.CtxRequestIDValue(f.ctx), time.Now()); err != nil {
				log.Printf("fallback routing recovery failed: %v", err)
			}
		} else if setting.IsCommercialMode() && f.protection.verdict.Class == "success" {
			if err := model.RecordRoutingOutcome(ch.RuntimeRoute, true, f.protection.status, f.attempt.FirstContentLatency(f.req.stream), time.Now()); err != nil {
				log.Printf("routing latency persistence failed: %v", err)
			}
		}
		traceStatus := f.protection.status
		if traceStatus == 0 {
			traceStatus = res.statusCode
		}
		f.finalizeResourceObservation(ch, res, traceStatus)
		f.protection.hardFailure.Observe(f.attempt.ID(), f.attempt.SentAt(), f.protection.verdict.Class, f.protection.status)
		f.span.EndAttempt(f.attempt, attemptOutcomeToMetric(res.outcome), res.statusCode)
		f.attempt = nil
		f.sw.firstContent = nil
		f.applyOutcome(res)
		f.noteAffinity(ch, res.outcome)
		switch res.outcome {
		case attemptSuccess, attemptClientError:
			return
		case attemptUncertain:
			f.uncertain = true
			if !f.sw.wrote {
				f.errorOut(http.StatusBadGateway, "server_error", "upstream_result_uncertain",
					fmt.Sprintf("upstream result for model %s is uncertain (the request may have executed): %v",
						f.req.modelName, res.cause))
			}
			return
		case attemptUpstreamError:
			if f.affinityEligible() && f.affinityRuleUsed && f.affinityPreferred == ch.ID && f.affinityMeta.SessionMode == setting.AffinitySessionStrict {
				f.strictUnavailable()
				return
			}
			// Rule-driven affinity with skip_retry_on_failure: the bound
			// channel failed and the operator asked not to fall over to
			// other channels. Surface the failure and stop the loop.
			if f.affinityEligible() && f.affinityRuleUsed && f.affinityMeta.SkipRetry && f.affinityPreferred == ch.ID {
				f.lastErr = res.cause
				if !f.sw.wrote {
					f.errorOut(http.StatusBadGateway, "server_error", "affinity_channel_failed",
						"the affinity-bound upstream failed")
				}
				return
			}
			if !retryAllowed {
				f.budgetStop = retryReason == "retry_window_exhausted" || retryReason == "attempt_budget_exhausted"
				break loop
			}
		}
	}
	f.exhausted()
}

// attemptOutcomeToMetric maps the internal attempt outcome to the metric
// package's classification.
func attemptOutcomeToMetric(o attemptOutcome) metric.AttemptClass {
	switch o {
	case attemptSuccess:
		return metric.AttemptSuccess
	case attemptClientError:
		return metric.AttemptClientError
	case attemptUnsupported:
		return metric.AttemptUnsupported
	case attemptUncertain:
		return metric.AttemptUncertain
	default:
		return metric.AttemptUpstreamError
	}
}

func ctxValueInt64(ctx context.Context, key any) int64 {
	v, _ := ctx.Value(key).(int64)
	return v
}

func ctxValueString(ctx context.Context, key any) string {
	v, _ := ctx.Value(key).(string)
	return v
}

func ctxValueBool(ctx context.Context, key any) bool {
	v, _ := ctx.Value(key).(bool)
	return v
}

// ---------------------------------------------------------------------------
// Chat relay: any inbound format x any channel (P3.2 format matrix)
// ---------------------------------------------------------------------------

// RelayChat serves POST /v1/chat/completions (OpenAI inbound).
func RelayChat(w http.ResponseWriter, r *http.Request) {
	relayChat(w, r, dto.InboundOpenAI)
}

// RelayClaudeChat serves POST /v1/messages (Claude inbound).
func RelayClaudeChat(w http.ResponseWriter, r *http.Request) {
	relayChat(w, r, dto.InboundClaude)
}

func relayChat(w http.ResponseWriter, r *http.Request, inbound dto.InboundFormat) {
	req := relayRequestFromContext(r)
	if req.modelName == "" {
		dto.WriteRelayError(w, http.StatusInternalServerError, inbound,
			"server_error", "internal_error", "request model is missing")
		return
	}

	// Parse the inbound protocol into IR. Validation happens before any
	// quota moves.
	ir, err := parseInboundChat(req.body, inbound)
	if err != nil {
		dto.WriteRelayError(w, http.StatusBadRequest, inbound,
			"invalid_request_error", "invalid_request_body", "invalid request body: "+err.Error())
		return
	}
	ir.Stream = req.stream

	// Billing multiplier validation (n / max_tokens) must precede the
	// pre-charge: what is validated is exactly what bills.
	if err := validateInboundChat(req.body, ir, inbound); err != nil {
		dto.WriteRelayError(w, http.StatusBadRequest, inbound,
			"invalid_request_error", "invalid_request_body", err.Error())
		return
	}

	// Use the same constrained group walk for admission and later attempts.
	// The first eligible group supplies the pre-charge price.
	flow := newRelayFlow(r.Context(), w, req, inbound, "chat")
	flow.chatIR = ir
	defer flow.finish()
	if _, err := flow.pick(); err != nil {
		if errors.Is(err, model.ErrStrictAffinity) {
			return // pick() already wrote the 503 strict-affinity response.
		}
		if errors.Is(err, model.ErrNoChannel) {
			flow.errorOut(http.StatusServiceUnavailable, "server_error", "no_available_channel",
				"no available channel for model "+req.modelName+" in the authorized groups")
			return
		}
		flow.errorOut(http.StatusInternalServerError, "server_error", "channel_selection_failed", err.Error())
		return
	}
	billingGroup := flow.settleGroup()

	// Pre-charge: the prompt estimate comes from the IR (protocol
	// independent), the completion budget from the native multiplier fields.
	// The pre-charge uses the first eligible group; the settlement uses the
	// actual serving group if a later attempt fails over.
	var estimate int64
	if inbound == dto.InboundClaude {
		estimate = relay.EstimateIRPreConsumeQuotaWithPriceData(flow.req.priceFor(billingGroup), ir)
	} else {
		estimate = relay.EstimatePreConsumeQuotaWithPriceData(flow.req.priceFor(billingGroup), flow.req.body)
	}
	middleware.SetRequestStage(flow.ctx, "billing")
	preQuota, preErr := req.reserveQuota(estimate)
	if preErr != nil {
		writePreConsumeError(flow.w, inbound, preErr)
		return
	}

	flow.preQuota = preQuota
	defer flow.refundUnlessSettled()

	flow.runChannels(func(ch *model.Channel) attemptResult {
		return chatAttempt(flow, ch, ir, inbound)
	})
}

func parseInboundChat(body []byte, inbound dto.InboundFormat) (*dto.ChatRequest, error) {
	if inbound == dto.InboundClaude {
		return dto.ParseClaudeChatRequest(body)
	}
	return dto.ParseOpenAIChatRequest(body)
}

// validateInboundChat applies the billing multiplier bounds per inbound
// protocol: OpenAI bodies carry n / max_tokens / max_completion_tokens;
// Claude bodies only max_tokens.
func validateInboundChat(body []byte, ir *dto.ChatRequest, inbound dto.InboundFormat) error {
	if inbound != dto.InboundClaude {
		return relay.ValidateChatRequest(body)
	}
	if ir.MaxTokens < 0 || ir.MaxTokens > common.MaxChatMaxTokens {
		return fmt.Errorf("max_tokens must be between 0 and %d, got %d", common.MaxChatMaxTokens, ir.MaxTokens)
	}
	return nil
}

func writePreConsumeError(w http.ResponseWriter, inbound dto.InboundFormat, err error) {
	if errors.Is(err, relay.ErrPricingExpression) {
		dto.WriteRelayError(w, http.StatusServiceUnavailable, inbound, "server_error", "pricing_expression_failed", relay.ErrPricingExpression.Error())
		return
	}
	if errors.Is(err, model.ErrNoChannel) {
		dto.WriteRelayError(w, http.StatusServiceUnavailable, inbound, "server_error", "no_available_channel", err.Error())
		return
	}
	if errors.Is(err, model.ErrPricingNotReady) {
		dto.WriteRelayError(w, http.StatusServiceUnavailable, inbound, "server_error", "pricing_not_ready", model.ErrPricingNotReady.Error())
		return
	}
	if status, code := relay.QuotaAdmissionError(err); status != 0 {
		var admission *model.QuotaAdmissionError
		message := err.Error()
		if errors.As(err, &admission) {
			common.ObserveQuotaAdmission(w, &admission.Snapshot)
			message = fmt.Sprintf("Estimated reservation requires %s nano-USD; available %s nano-USD; already reserved %s nano-USD (%s).", admission.Snapshot.RequiredNano, admission.Snapshot.AvailableNano, admission.Snapshot.ReservedNano, admission.Snapshot.Scope)
		}
		dto.WriteRelayError(w, status, inbound,
			"insufficient_quota", code, message)
		return
	}
	dto.WriteRelayError(w, http.StatusInternalServerError, inbound,
		"server_error", "pre_consume_failed", err.Error())
}

// convertChatRequest resolves the provider model only for the current attempt.
func convertChatRequest(adaptor channel.ChatAdaptor, ch *model.Channel, ir *dto.ChatRequest, inbound dto.InboundFormat, public string) ([]byte, error) {
	request := *ir
	request.Model = public
	switch adaptor.NativeInboundFormat() {
	case dto.InboundGemini:
		if ch.RuntimeModel != "" {
			request.Model = ch.RuntimeModel
		}
		if !dto.CanReplayGeminiTools(&request, inbound) {
			return nil, dto.ErrUnsupportedConversion
		}
	case dto.InboundOpenAI:
		// The OpenAI tool-call extension carries Google signatures.
	default:
		for _, msg := range request.Messages {
			for _, call := range msg.ToolCalls {
				if call.ThoughtSignature != "" {
					return nil, dto.ErrUnsupportedConversion
				}
			}
		}
	}
	return adaptor.ConvertChatRequest(&request)
}

// chatAttempt relays one chat attempt through one channel. When the
// channel speaks the client's protocol natively the bodies pass through
// byte-faithfully; otherwise the IR conversion path applies (P3.2 matrix).
func chatAttempt(flow *relayFlow, ch *model.Channel, ir *dto.ChatRequest, inbound dto.InboundFormat) attemptResult {
	adaptor, err := relay.GetChatAdaptor(ch.Type, channel.ConnectionOptions{APIVersion: ch.APIVersion})
	if err != nil {
		return attemptResult{outcome: attemptUpstreamError, cause: fmt.Errorf("channel %d: %v", ch.ID, err)}
	}

	// Build the outbound body: passthrough for native protocols, IR
	// conversion for everything else.
	var outBody []byte
	passthrough := adaptor.NativeInboundFormat() == inbound
	if passthrough {
		outBody, err = adaptor.PreparePassthroughBody(flow.req.body, flow.req.stream)
	} else {
		outBody, err = convertChatRequest(adaptor, ch, ir, inbound, flow.req.modelName)
	}
	if err != nil {
		if errors.Is(err, dto.ErrUnsupportedConversion) {
			return attemptResult{outcome: attemptUnsupported, cause: err}
		}
		return attemptResult{outcome: attemptUpstreamError,
			cause: fmt.Errorf("channel %d: convert request: %v", ch.ID, err)}
	}

	// Select the upstream key once per attempt: the URL of signed
	// providers depends on it and round-robin channels advance their
	// cursor on every selection.
	upstreamKey, keyIdx := flow.selectKey(ch)
	call := upstreamCall{
		method: http.MethodPost,
		url:    adaptor.ChatURL(ch.BaseURL, upstreamKey, flow.req.modelName, flow.req.stream),
		body:   outBody,
		key:    upstreamKey,
		keyIdx: keyIdx,
	}
	resp, fail := flow.callUpstream(ch, adaptor, call)
	if fail != nil {
		return *fail
	}
	defer resp.Body.Close()

	if passthrough {
		usage, content, herr := adaptor.HandlePassthroughResponse(flow.w, resp, flow.req.stream)
		if errors.Is(herr, dto.ErrInvalidChatResponse) {
			flow.recordProviderReadFailure(herr)
			flow.protection.unsafe = true
			return attemptResult{outcome: attemptUpstreamError, statusCode: resp.StatusCode, cause: herr}
		}
		return settleChatAttempt(flow, ch, ir, usage, content, herr)
	}
	return convertedChatAttempt(flow, ch, adaptor, ir, inbound, resp)
}

// convertedChatAttempt serves a cross-format attempt: the upstream speaks
// a different protocol than the client, so responses flow through IR and
// are re-serialized in the inbound format.
func convertedChatAttempt(flow *relayFlow, ch *model.Channel, adaptor channel.ChatAdaptor,
	ir *dto.ChatRequest, inbound dto.InboundFormat, resp *http.Response) attemptResult {

	// A successful transport can still carry a failed generation. Never replay it.
	flow.protection.unsafe = true
	if !flow.req.stream || common.AssertJSONContentType(resp.Header.Get("Content-Type")) {
		chatResp, err := adaptor.ParseChatResponse(resp)
		if err != nil {
			flow.recordProviderReadFailure(err)
			return attemptResult{outcome: attemptUpstreamError, statusCode: resp.StatusCode, cause: err}
		}
		if chatResp.Model == "" || ch.RuntimeModel != "" && ch.RuntimeModel != flow.req.modelName {
			chatResp.Model = flow.req.modelName
		}
		flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, Complete: true, HasOutput: chatResp.BillingOutput || strings.TrimSpace(chatResp.OutputText()) != "", Filtered: chatResp.BillingFiltered || common.FilteredFinish(chatResp.FinishReason)})
		if inbound == dto.InboundClaude || inbound == dto.InboundGemini {
			for _, call := range chatResp.ToolCalls {
				if _, err := dto.GeminiToolArguments(call.Name, call.Arguments); err != nil {
					return undeliverableChat(flow, chatResp.Usage, err)
				}
			}
		}
		if !flow.req.stream {
			err := relay.WriteChatResponse(flow.w, inbound, chatResp)
			if err == nil {
				flow.sw.RecordResponseComplete()
			} else if !flow.sw.wrote {
				return undeliverableChat(flow, chatResp.Usage, err)
			}
			return settleChatAttempt(flow, ch, ir, chatResp.Usage, chatResp.OutputText(), chatDeliveryError(chatResp.FinishReason, err))
		}
		emitter := relay.NewChatStreamEmitter(flow.w, inbound, flow.req.modelName)
		if chatResp.Text != "" {
			if flow.attempt != nil {
				flow.attempt.RecordFirstToken()
			}
			if err := emitter.Emit(&dto.ChatStreamEvent{TextDelta: chatResp.Text}); err != nil {
				return settleChatAttempt(flow, ch, ir, chatResp.Usage, chatResp.OutputText(), err)
			}
		}
		if len(chatResp.ToolCalls) > 0 {
			if flow.attempt != nil {
				flow.attempt.RecordFirstToken()
			}
			deltas := make([]dto.ToolCallDelta, 0, len(chatResp.ToolCalls))
			for i, call := range chatResp.ToolCalls {
				deltas = append(deltas, dto.ToolCallDelta{Index: i, ID: call.ID, Name: call.Name, ThoughtSignature: call.ThoughtSignature, Fragment: call.Arguments})
			}
			if err := emitter.Emit(&dto.ChatStreamEvent{ToolCalls: deltas}); err != nil {
				return settleChatAttempt(flow, ch, ir, chatResp.Usage, chatResp.OutputText(), err)
			}
		}
		finishErr := emitter.Finish(chatResp.Usage, chatResp.FinishReason)
		if finishErr == nil {
			flow.sw.RecordResponseComplete()
		}
		return settleChatAttempt(flow, ch, ir, chatResp.Usage, chatResp.OutputText(), chatDeliveryError(chatResp.FinishReason, finishErr))
	}

	reader, err := adaptor.StreamChatEvents(resp)
	if err != nil {
		return attemptResult{outcome: attemptUpstreamError,
			cause: fmt.Errorf("channel %d: open stream: %v", ch.ID, err)}
	}
	defer reader.Close()

	emitter := relay.NewChatStreamEmitter(flow.w, inbound, flow.req.modelName)
	var lastUsage *relay.Usage
	var receivedRunes, visibleRunes int64
	var finishReason string
	sawToolCalls := false
	clientGone := false
	var streamError error
	for {
		ev, err := reader.Next()
		if err != nil {
			if err != io.EOF {
				log.Printf("chat stream ended with error: %v", err)
				streamError = err
			}
			break
		}
		if ev.Usage != nil && (ev.Usage.TotalTokens() > 0 || ev.Usage.UsageSource == "upstream_adapted") {
			lastUsage = ev.Usage
		}
		if ev.FinishReason != "" {
			finishReason = ev.FinishReason
		}
		flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, HasOutput: ev.BillingOutput || strings.TrimSpace(ev.OutputText()) != "", Filtered: ev.BillingFiltered})
		if ev.TextDelta != "" || ev.ReasoningDelta != "" || len(ev.ToolCalls) > 0 {
			textRunes := int64(utf8.RuneCountInString(ev.TextDelta) + utf8.RuneCountInString(ev.ReasoningDelta))
			receivedRunes += textRunes
			for _, call := range ev.ToolCalls {
				receivedRunes += int64(utf8.RuneCountInString(call.Name) + utf8.RuneCountInString(call.Fragment))
			}
			if flow.attempt != nil {
				flow.attempt.RecordFirstToken()
			}
			if len(ev.ToolCalls) > 0 {
				sawToolCalls = true
			}
			if eerr := emitter.Emit(ev); eerr != nil {
				// The client is gone; keep draining the upstream so the
				// usage report still settles the bill.
				clientGone = true
				continue
			}
			// Google and Claude buffer tool calls until Finish. Claude also
			// buffers subsequent text to preserve its content block ordering.
			if inbound == dto.InboundOpenAI {
				visibleRunes = receivedRunes
			} else if inbound == dto.InboundGemini || !sawToolCalls {
				visibleRunes += textRunes
			}

		}
	}
	// Gemini ends a tool-carrying stream with a plain STOP; every client
	// protocol spells a tool-call finish explicitly (OpenAI tool_calls,
	// Claude tool_use), so the terminal reason is normalized here.
	if sawToolCalls && finishReason == "stop" {
		finishReason = "tool_calls"
	}
	if streamError == nil && finishReason == "" {
		streamError = io.ErrUnexpectedEOF
	}
	if streamError == nil && !clientGone {
		streamError = emitter.Finish(lastUsage, finishReason)
		if streamError == nil {
			flow.sw.RecordResponseComplete()
		}
	}
	if clientGone {
		flow.span.MarkStreamInterrupted()
		if streamError == nil {
			streamError = context.Canceled
		}
	}
	if streamError != nil && !clientGone && !flow.sw.wrote && flow.ctx.Err() == nil {
		return undeliverableChat(flow, lastUsage, streamError)
	}
	if streamError == nil && finishReason != "content_filter" || clientGone {
		visibleRunes = receivedRunes
	}
	if lastUsage == nil && visibleRunes > 0 {
		lastUsage = &relay.Usage{UsageSource: "estimated", CompletionTokens: dto.EstimateRuneTokens(visibleRunes)}
	}
	flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, Complete: streamError == nil, Filtered: common.FilteredFinish(finishReason), Interrupted: streamError != nil && !common.FilteredFinish(finishReason)})
	return settleChatAttempt(flow, ch, ir, lastUsage, "", chatDeliveryError(finishReason, streamError))
}

var errChatFiltered = errors.New("response blocked by the provider content policy")

// A completed policy refusal is a client-visible result with separate health attribution.
func chatDeliveryError(finish string, err error) error {
	if err == nil && common.FilteredFinish(finish) {
		return errChatFiltered
	}
	return err
}

// Undelivered provider output is observed for diagnostics but never charged to the client.
func undeliverableChat(flow *relayFlow, usage *relay.Usage, err error) attemptResult {
	if usage != nil {
		flow.attempt.RecordUsage(usage.PromptTokens, usage.CompletionTokens)
	}
	flow.attempt.RecordResourceResult(metric.ResourceFailure)
	return attemptResult{outcome: attemptUpstreamError, cause: err}
}

// settleChatAttempt balances the books of a successful attempt: missing
// usage falls back to the IR-based estimate so a usage-less upstream still
// bills (P2 invariant).
func settleChatAttempt(flow *relayFlow, ch *model.Channel, ir *dto.ChatRequest, usage *relay.Usage, content string, responseErrors ...error) attemptResult {
	var responseErr error
	if len(responseErrors) > 0 {
		responseErr = responseErrors[0]
	}
	if responseErr == nil {
		responseErr = flow.sw.writeError
	}
	if responseErr == nil && !flow.sw.responseCompleted {
		responseErr = flow.ctx.Err()
		if responseErr == nil {
			responseErr = io.ErrUnexpectedEOF
		}
	}
	if responseErr == nil && flow.sw.billingFacts.Filtered {
		responseErr = errChatFiltered
	}
	status := middleware.RecordRelayOutcome(flow.ctx, responseErr, flow.sw.responseCompleted)
	filtered := errors.Is(responseErr, errChatFiltered)
	flow.sw.RecordBillingFacts(common.ResponseBillingFacts{Observed: true, HasOutput: strings.TrimSpace(content) != "", Complete: flow.sw.responseCompleted, Filtered: filtered, Interrupted: flow.req.stream && status != 1 && !filtered})
	if filtered {
		flow.attempt.RecordResourceResult(metric.ResourceCustomerError)
		middleware.SetRequestFailure(flow.ctx, "response", "content_filtered", "The provider blocked the response.")
	} else if flow.sw.responseCompleted {
		flow.attempt.RecordResourceResult(metric.ResourceSuccess)
	}
	if status != 1 && flow.req.stream && !filtered {
		flow.span.MarkStreamInterrupted()
	}
	// An empty failed response has no confirmed usage to settle.
	// The deferred refund releases the reservation exactly once.
	if status != 1 && (usage == nil || usage.TotalTokens() == 0) && content == "" && ch.BillingPolicy.Exemption(flow.sw.billingFacts) == "" {
		if filtered {
			return attemptResult{outcome: attemptClientError, statusCode: http.StatusOK}
		}
		return attemptResult{outcome: attemptUpstreamError, cause: responseErr}
	}
	if flow.attempt != nil {
		if usage != nil && usage.UsageSource != "estimated" {
			flow.attempt.RecordUsage(usage.PromptTokens, usage.CompletionTokens)
		}
		if !flow.req.stream && content != "" {
			flow.attempt.RecordFirstToken()
		}
	}
	switch {
	case usage == nil:
		usage = relay.EstimateIRUsage(ir, content)
	case usage.UsageSource == "estimated":
		usage.PromptTokens = relay.EstimateTokens(ir.FullInputText())
	case usage.TotalTokens() == 0 && usage.UsageSource != "upstream" && usage.UsageSource != "upstream_adapted":
		usage = relay.EstimateIRUsage(ir, content)
	}
	usage.RequestStatus = status
	flow.annotateUsage(usage)
	usage.RequestProtocol = flow.req.protocol
	usage.RoutingFallback = flow.modelFallback || len(flow.trail) > 1 || ch.RuntimeStage != model.RoutingNormal
	usage.ActualVendor = flow.vendor
	if err := relay.PostConsumeQuotaWithPrice(flow.channelPrice(ch, usage), flow.req.userID, flow.req.tokenID, flow.req.tokenName,
		flow.req.tokenUnlimited, ch.ID, flow.req.modelName, usage,
		flow.preQuota, flow.trailString(), time.Since(flow.startTime).Milliseconds(), middleware.CtxRequestIDValue(flow.ctx), flow.req.requestedModel); err != nil {
		if relay.SettlementOwnsReservation(err) {
			flow.settled = true
		}
		log.Printf("post consume quota failed: %s", relay.SettlementFailureMessage(err))
		service.NotifyBillingFailure(flow.req.userID, relay.SettlementFailureMessage(err))
		flow.observeSettlementFailure(err)
		flow.observePricingFailure(err)
		if observation := middleware.RequestObservation(flow.ctx); observation != nil {
			observation.Outcome = 2
		}
		return attemptResult{outcome: attemptUpstreamError, statusCode: http.StatusOK, cause: err}
	}
	flow.settled = true
	if filtered {
		return attemptResult{outcome: attemptClientError, statusCode: http.StatusOK, usage: usage}
	}
	if status != 1 {
		return attemptResult{outcome: attemptUpstreamError, statusCode: http.StatusOK, cause: responseErr, usage: usage, content: content}
	}
	return attemptResult{outcome: attemptSuccess, statusCode: http.StatusOK, usage: usage, content: content}
}

func (f *relayFlow) observeSettlementFailure(err error) {
	if errors.Is(err, relay.ErrPricingExpression) {
		return
	}
	middleware.SetRequestFailure(f.ctx, "billing", "settlement_failed", relay.SettlementFailureMessage(err))
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		observation.Outcome = 2
	}
}

func (f *relayFlow) observePricingFailure(err error) {
	if !errors.Is(err, relay.ErrPricingExpression) {
		return
	}
	message := "The frozen billing expression failed; no charge is collected. Refund processing is pending."
	var failure *relay.PricingSettlementError
	if errors.As(err, &failure) && failure.Recorded && failure.Cause == nil {
		message = "The frozen billing expression failed; no charge was collected and its reservation was refunded."
	}
	middleware.SetRequestFailure(f.ctx, "billing", "pricing_expression_failed", message)
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		observation.Outcome = 2
	}
}

func (f *relayFlow) annotateUsage(usage *relay.Usage) {
	switch usage.UsageSource {
	case "upstream", "upstream_adapted", "estimated":
	default:
		usage.UsageSource = "unknown"
	}
	usage.UpstreamRequestID = f.attempt.ProviderRequestID()
	if observation := middleware.RequestObservation(f.ctx); observation != nil {
		observation.Entry.UpstreamRequestID = usage.UpstreamRequestID
		observation.Entry.UsageSource = usage.UsageSource
	}
}

// disableBrokenKey isolates a failing upstream credential. Single-key
// channels are auto-disabled as a whole; multi-key channels lose only the
// offending key and only get disabled once every key is dead.
func disableBrokenKey(ch *model.Channel, keyIdx, statusCode int) {
	if !ch.IsMultiKey() {
		if err := service.DisableChannel(ch.ID, fmt.Sprintf("upstream returned %d", statusCode)); err != nil {
			log.Printf("auto-disable channel %d failed: %v", ch.ID, err)
		}
		return
	}
	allDisabled, err := model.DisableChannelKey(ch.ID, keyIdx)
	if err != nil {
		log.Printf("disable key %d of channel %d failed: %v", keyIdx, ch.ID, err)
		return
	}
	if allDisabled {
		if err := service.DisableChannel(ch.ID,
			fmt.Sprintf("every upstream key failed (last: %d)", statusCode)); err != nil {
			log.Printf("auto-disable channel %d failed: %v", ch.ID, err)
		}
		return
	}
	log.Printf("channel %d: upstream key %d disabled after %d, other keys keep serving",
		ch.ID, keyIdx, statusCode)
}

func ListModels(w http.ResponseWriter, r *http.Request) {
	region, err := model.ActiveRegionProfile()
	if err != nil {
		common.RelayError(w, 503, "server_error", "region_unavailable", "active deployment policy is unavailable")
		return
	}
	group, _ := r.Context().Value(common.CtxUsingGroup).(string)
	groups := []string{group}
	if group == common.AutoGroup {
		groups, _ = r.Context().Value(common.CtxAutoGroups).([]string)
	}
	limits, _ := r.Context().Value(common.CtxTokenModelLimits).(string)
	allowedModels := model.SplitList(limits)
	available := make(map[string]struct{})
	for _, candidateGroup := range groups {
		models, err := model.ListModelsByGroup(candidateGroup)
		if err != nil {
			common.RelayError(w, http.StatusInternalServerError,
				"server_error", "list_models_failed", err.Error())
			return
		}
		for _, name := range models {
			if slices.Contains(allowedModels, name) {
				available[name] = struct{}{}
			}
		}
	}
	models := make([]string, 0, len(available))
	for name := range available {
		models = append(models, name)
	}
	slices.Sort(models)
	data := make([]map[string]any, 0, len(models))
	for _, m := range models {
		allowed, err := region.CheckModel(m)
		if err != nil {
			common.RelayError(w, 503, "server_error", "region_unavailable", "regional model policy could not be verified")
			return
		}
		if !allowed {
			continue
		}
		data = append(data, map[string]any{
			"id":       m,
			"object":   "model",
			"created":  0,
			"owned_by": "starhub",
		})
	}
	common.WriteJSON(w, http.StatusOK, map[string]any{"object": "list", "data": data})
}
