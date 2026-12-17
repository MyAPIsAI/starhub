package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"

	"starhub/common"
	"starhub/model"
)

type requestLogKey struct{}

// RequestLogObservation is shared by the synchronous middleware and relay chain.
// It never retains credentials, prompts, response content, or provider errors.
type RequestLogObservation struct {
	StartedAt           time.Time
	RoutingAttempts     []model.RoutingTraceAttempt
	DecisionCount       int64
	Entry               model.Log
	Stage               string
	Outcome             int
	ClientDisconnected  bool
	ResponseCompleted   bool
	ResponseCompletedAt time.Time
	ResponseEndedAt     time.Time
}

// MarkResponseCompleted is called only after a valid protocol response was
// written successfully. A subsequent context cancellation is not an interruption.
func MarkResponseCompleted(ctx context.Context) {
	if value := RequestObservation(ctx); value != nil && !value.ClientDisconnected {
		if !value.ResponseCompleted {
			value.ResponseCompleted = true
			value.ResponseCompletedAt = time.Now()
		}
	}
}

func RequestObservation(ctx context.Context) *RequestLogObservation {
	value, _ := ctx.Value(requestLogKey{}).(*RequestLogObservation)
	return value
}

func SetRequestStage(ctx context.Context, stage string) {
	if value := RequestObservation(ctx); value != nil {
		value.Stage = stage
	}
}

func SetRequestFailure(ctx context.Context, stage, code, message string) {
	if value := RequestObservation(ctx); value != nil {
		value.Stage = stage
		value.Entry.FailureStage, value.Entry.ErrorCode, value.Entry.ErrorMessage = stage, code, message
	}
}

func observesRelay(r *http.Request) bool {
	playgroundRelay := false
	if suffix, ok := strings.CutPrefix(r.URL.Path, "/api/playground/"); ok {
		_, action, found := strings.Cut(suffix, "/")
		playgroundRelay = found && (action == "chat/completions" || action == "responses" || action == "messages")
		// Gemini playground calls carry the model ID in the final path segment.
		if method, ok := strings.CutPrefix(action, "gemini/"); ok && !strings.Contains(method, "/") {
			if i := strings.LastIndexByte(method, ':'); i > 0 {
				method = method[i+1:]
			}
			playgroundRelay = method == "generateContent" || method == "streamGenerateContent"
		}
	}
	return r.Method == http.MethodPost && (strings.HasPrefix(r.URL.Path, "/v1/") ||
		strings.HasPrefix(r.URL.Path, "/v1beta/models/") || playgroundRelay) &&
		!strings.HasPrefix(r.URL.Path, "/v1/conversations") && !strings.HasSuffix(r.URL.Path, "/cancel")
}

// RequestLog wraps admission as well as dispatch, so rejected requests remain visible.
func RequestLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !observesRelay(r) {
			next.ServeHTTP(w, r)
			return
		}
		started := time.Now()
		// An untrusted caller-supplied ID must never identify another billing row.
		id := GenerateRequestID()
		if model.DB != nil {
			if err := model.BeginEventAudit(id, started); err != nil {
				log.Printf("event audit receipt persistence failed: %v", err)
			}
		}
		w.Header().Set("X-StarHub-Request-Id", id)
		w.Header().Set("X-Request-Id", id)
		observation := &RequestLogObservation{StartedAt: started, Stage: "admission", Entry: model.Log{
			RequestID: id, RequestPath: boundedLogText(r.URL.Path, 256), RequestObserved: true,
			AdmittedAt: started.Unix(), Protocol: "OpenAI",
		}}
		if strings.HasPrefix(r.URL.Path, "/v1beta/") {
			observation.Entry.Protocol = "Gemini"
		}
		if r.URL.Path == "/v1/messages" {
			observation.Entry.Protocol = "Anthropic"
		}
		ctx := context.WithValue(r.Context(), ctxRequestIDKey{}, id)
		ctx = common.WithValues(ctx, common.CtxRequestID, id)
		ctx = context.WithValue(ctx, requestLogKey{}, observation)
		recorder := &requestLogWriter{ResponseWriter: w, observation: observation}
		completed := false
		defer func() {
			entry := &observation.Entry
			entry.HTTPStatus = recorder.status
			if entry.HTTPStatus == 0 && completed {
				entry.HTTPStatus = http.StatusOK
			}
			entry.Status = observation.Outcome
			if entry.Status == 0 {
				entry.Status = 1
				if entry.HTTPStatus >= 400 {
					entry.Status = 2
				}
			}
			if entry.Status == 1 && entry.HTTPStatus >= 400 {
				entry.Status = 2
			}
			if !completed {
				entry.Status = 2
				SetRequestFailure(ctx, observation.Stage, "request_interrupted", "Request processing did not complete.")
			}
			// Explicit relay outcomes take precedence over late lifecycle signals.
			// In particular, cancellation must not replace success or billing errors.
			if completed && observation.Outcome == 0 && !observation.ResponseCompleted &&
				(observation.ClientDisconnected || errors.Is(r.Context().Err(), context.Canceled)) {
				entry.Status = 3
			}
			if entry.Status != 1 {
				if entry.FailureStage == "" {
					entry.FailureStage = observation.Stage
				}
				if entry.ErrorCode == "" {
					entry.ErrorCode = safeResponseCode(recorder.body.Bytes())
				}
				if entry.Status == 3 {
					entry.ErrorCode = "request_cancelled"
				}
				if entry.ErrorCode == "" {
					entry.ErrorCode = "request_failed"
				}
				if entry.ErrorMessage == "" {
					entry.ErrorMessage = "Request did not complete. See the HTTP status and failure stage."
				}
			} else {
				entry.FailureStage, entry.ErrorCode, entry.ErrorMessage = "", "", ""
			}
			entry.AdmissionRejected = entry.Status != 1 && entry.UpstreamAttempts == 0
			entry.DurationMs = time.Since(started).Milliseconds()
			entry.TimingVersion = 1
			entry.ResponseCompleted = observation.ResponseCompleted
			entry.RequestDurationMS = entry.DurationMs
			responseEnd := observation.ResponseCompletedAt
			if responseEnd.IsZero() {
				responseEnd = observation.ResponseEndedAt
			}
			if !responseEnd.IsZero() {
				duration := max(int64(0), responseEnd.Sub(started).Milliseconds())
				entry.ResponseDurationMS = &duration
			}
			entry.CreatedAt = time.Now().Unix()
			entry.RoutingEvidence = model.EncodeRoutingTrace(observation.RoutingAttempts)
			if model.DB != nil {
				if err := model.PersistRequestObservation(entry, observation.DecisionCount); err != nil {
					log.Printf("request log persistence failed: request=%s: %v", id, err)
				}
			}
		}()
		next.ServeHTTP(recorder, r.WithContext(ctx))
		completed = true
	})
}

func boundedLogText(value string, limit int) string {
	runes := []rune(value)
	if len(runes) > limit {
		runes = runes[:limit]
	}
	return string(runes)
}

var requestErrorCode = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)

func safeResponseCode(body []byte) string {
	var envelope struct {
		Error struct {
			Code string `json:"code"`
			Type string `json:"type"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &envelope) != nil {
		return ""
	}
	for _, code := range []string{envelope.Error.Code, envelope.Error.Type} {
		if requestErrorCode.MatchString(code) {
			return code
		}
	}
	return ""
}

type requestLogWriter struct {
	http.ResponseWriter
	observation *RequestLogObservation
	status      int
	body        bytes.Buffer
}

func (w *requestLogWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *requestLogWriter) RecordGatewayFailure(code string) {
	entry := &w.observation.Entry
	if entry.ErrorCode != "" || !requestErrorCode.MatchString(code) {
		return
	}
	entry.FailureStage = w.observation.Stage
	entry.ErrorCode = code
	entry.ErrorMessage = gatewayFailureMessage(code)
	if code == "token_quota_exhausted" && entry.FailureStage == "authentication" {
		entry.ErrorMessage = "The API key quota is exhausted. The request reservation budget was not calculated."
	}
	if evidence := entry.AdmissionEvidence; evidence != nil {
		entry.ErrorMessage = fmt.Sprintf("Estimated reservation requires %s nano-USD; available %s nano-USD; already reserved %s nano-USD (%s).", evidence.RequiredNano, evidence.AvailableNano, evidence.ReservedNano, evidence.Scope)
	}
}

func (w *requestLogWriter) RecordQuotaAdmission(evidence common.QuotaAdmissionSnapshot) {
	w.observation.Entry.AdmissionEvidence = &evidence
}

func gatewayFailureMessage(code string) string {
	switch code {
	case "login_required":
		return "A valid signed-in session is required."
	case "session_security_changed":
		return "The session security state changed. Sign in again."
	case "user_lookup_failed":
		return "The account could not be checked temporarily."
	case "expected_account_invalid":
		return "The expected account header is invalid."
	case "session_account_mismatch":
		return "The current account differs from the confirmed account."
	case "staff_security_required":
		return "The account must complete the required staff security setup."
	case "invalid_json":
		return "The request body is not valid JSON."
	case "invalid_request_body":
		return "The request body does not satisfy the API requirements."
	case "model_required":
		return "The model field is required."
	case "model_not_allowed":
		return "The model is not in the API key's model whitelist."
	case "unsupported_stream_format":
		return "Native Gemini streaming requires alt=sse."
	case "missing_api_key":
		return "No API key was provided with the request."
	case "invalid_api_key":
		return "The API key is missing or invalid."
	case "token_disabled":
		return "The API key is disabled."
	case "token_expired":
		return "The API key has expired."
	case "ip_not_allowed":
		return "The client IP is not in the API key's allow-list."
	case "insufficient_balance":
		return "The available account balance cannot cover the estimated reservation."
	case "token_quota_exhausted":
		return "The API key's available quota cannot cover this request."
	case "model_pricing_not_configured":
		return "The model requires explicit pricing before it can be called."
	case "token_not_found":
		return "The API key is unavailable to the authenticated account."
	case "playground_unlock_required":
		return "The API key must be unlocked for this Playground session."
	case "user_unavailable":
		return "The authenticated account is unavailable."
	case "key_unavailable":
		return "The account or API key is unavailable."
	case "key_decryption_failed":
		return "The API key could not be prepared for this request."
	case "token_lookup_failed":
		return "The API key could not be checked. Please retry later."
	default:
		return "The gateway could not complete the request (" + code + ")."
	}
}
func (w *requestLogWriter) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	if status >= 100 && status < 200 {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.status = status
	if status >= 400 {
		common.ClearRelayRouteHeaders(w.Header())
	}
	w.ResponseWriter.WriteHeader(status)
}
func (w *requestLogWriter) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if w.status >= 400 && w.body.Len() < 4096 {
		_, _ = w.body.Write(data[:min(len(data), 4096-w.body.Len())])
	}
	n, err := w.ResponseWriter.Write(data)
	w.observation.ResponseEndedAt = time.Now()
	if err == nil && n != len(data) {
		err = io.ErrShortWrite
	}
	if err != nil {
		w.observation.ClientDisconnected = true
	}
	return n, err
}
func (w *requestLogWriter) Flush() {
	_ = w.FlushError()
}

func (w *requestLogWriter) FlushError() error {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	err := http.NewResponseController(w.ResponseWriter).Flush()
	if err != nil && !errors.Is(err, http.ErrNotSupported) {
		w.observation.ClientDisconnected = true
	}
	return err
}

// RecordRelayOutcome distinguishes a transport failure from an HTTP 200 stream.
func RecordRelayOutcome(ctx context.Context, err error, completed ...bool) int {
	value := RequestObservation(ctx)
	responseCompleted := value != nil && value.ResponseCompleted
	if len(completed) > 0 {
		responseCompleted = completed[0]
	}
	status := 1
	if err != nil {
		status = 2
	}
	if errors.Is(err, context.Canceled) || (err == nil && !responseCompleted && errors.Is(ctx.Err(), context.Canceled)) {
		status = 3
	}
	if err == nil && !responseCompleted && ctx.Err() != nil && status == 1 {
		status = 2
	}
	if value != nil {
		if value.ClientDisconnected {
			status = 3
		}
		value.Outcome = status
		if status != 1 {
			code := "upstream_response_incomplete"
			if status == 3 {
				code = "request_cancelled"
			}
			SetRequestFailure(ctx, "response", code, "The response was not completed.")
		}
	}
	return status
}
