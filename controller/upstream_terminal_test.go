package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"starhub/internal/upstream"
	"starhub/relay/dto"
)

func TestUpstreamTerminalKeepsSpecificErrorsAtRetryLimit(t *testing.T) {
	for _, tc := range []struct {
		status int
		header string
		code   string
	}{
		{http.StatusTooManyRequests, "7", "upstream_rate_limited"},
		{http.StatusServiceUnavailable, "7", "upstream_unavailable"},
		{http.StatusGatewayTimeout, "", "upstream_unavailable"},
	} {
		t.Run(strconv.Itoa(tc.status), func(t *testing.T) {
			flow, recorder := newRetryFlow(t, t.Context(), "retry-model")
			flow.budgetStop = true
			flow.lastUpstream = relayProtection{status: tc.status, verdict: upstream.HTTP(tc.status, nil, tc.header, upstream.CurrentPolicy())}
			if !flow.upstreamTerminal() || recorder.Code != tc.status || recorder.Header().Get("Retry-After") != tc.header {
				t.Fatalf("status=%d retry-after=%q, want %d/%q", recorder.Code, recorder.Header().Get("Retry-After"), tc.status, tc.header)
			}
			if got := upstreamPublicErrorCode(flow.lastUpstream.verdict.Class); got != tc.code {
				t.Errorf("code=%q, want %q", got, tc.code)
			}
		})
	}
}

func TestUpstreamTerminalHTTPContract(t *testing.T) {
	for _, tc := range []struct{ upstream, client int }{
		{400, 400}, {401, 502}, {403, 502}, {429, 429},
		{500, 502}, {502, 502}, {503, 503}, {504, 504},
	} {
		t.Run(strconv.Itoa(tc.upstream), func(t *testing.T) {
			recorder := httptest.NewRecorder()
			flow := newRelayFlow(t.Context(), recorder, relayRequest{}, dto.InboundOpenAI, "chat")
			defer flow.finish()
			flow.lastUpstream = relayProtection{status: tc.upstream, verdict: upstream.Verdict{Class: "upstream_failure", Delay: 7}}
			if !flow.upstreamTerminal() || recorder.Code != tc.client || recorder.Header().Get("Retry-After") != "7" {
				t.Fatalf("upstream=%d client=%d retry-after=%q, want %d/7", tc.upstream, recorder.Code, recorder.Header().Get("Retry-After"), tc.client)
			}
			var body struct {
				Error struct {
					Code string `json:"code"`
				} `json:"error"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil || body.Error.Code != "upstream_unavailable" {
				t.Fatalf("unexpected public error: %s", recorder.Body.String())
			}
		})
	}
}

func TestUpstreamPublicErrorCodes(t *testing.T) {
	for class, want := range map[string]string{
		"credential_rejected": "upstream_credential_rejected", "quota_exhausted": "upstream_quota_exhausted",
		"model_unavailable": "upstream_model_unavailable", "rate_limited": "upstream_rate_limited",
		"request_rejected": "upstream_request_rejected", "upstream_failure": "upstream_unavailable",
		"transport_failure": "upstream_unavailable", "unknown_internal_class": "upstream_unavailable", "": "upstream_unavailable",
	} {
		if got := upstreamPublicErrorCode(class); got != want {
			t.Fatalf("class=%q code=%q, want %q", class, got, want)
		}
	}
}
