package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/model"
	"starhub/relay/channel/openai"
)

// runRetryHTTPFixture exercises admission, send tracking and error classification.
func runRetryHTTPFixture(t *testing.T, flow *relayFlow, ch *model.Channel, status int, uncertain bool) attemptResult {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if uncertain {
			conn, _, err := w.(http.Hijacker).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			_ = conn.Close()
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		fmt.Fprint(w, `{"error":{"message":"fixture failure"}}`)
	}))
	defer server.Close()
	resp, result := flow.callUpstream(ch, openai.Adaptor{}, upstreamCall{
		method: http.MethodPost, url: server.URL + "/v1/chat/completions", key: ch.Key,
		body: []byte(`{"messages":[]}`), sideEffect: uncertain,
	})
	if result != nil {
		return *result
	}
	resp.Body.Close()
	return attemptResult{outcome: attemptSuccess, statusCode: resp.StatusCode}
}
