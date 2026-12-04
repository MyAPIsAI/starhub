package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"starhub/common"
)

func TestConcurrencyErrorsRetainNativeProtocolAndMachineReason(t *testing.T) {
	for _, path := range []string{"/v1/chat/completions", "/v1/messages", "/v1beta/models/fixture:streamGenerateContent"} {
		t.Run(path, func(t *testing.T) {
			ResetConcurrency()
			ConfigureConcurrency(0, 1)
			t.Cleanup(func() { ConfigureConcurrency(50, 0) })
			entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
			handler := ConcurrencyLimit(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { close(entered); <-release }))
			request := func() *http.Request {
				r := httptest.NewRequest(http.MethodPost, path, nil)
				return r.WithContext(common.WithValues(r.Context(), common.CtxUserID, int64(1)))
			}
			go func() { defer close(done); handler.ServeHTTP(httptest.NewRecorder(), request()) }()
			<-entered
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, request())
			close(release)
			<-done
			if w.Code != 429 || w.Header().Get("X-StarHub-Error-Code") != "platform_concurrency_exceeded" || w.Header().Get("Retry-After") != "1" {
				t.Fatal(w.Code, w.Header())
			}
			var body map[string]json.RawMessage
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if path == "/v1/messages" && string(body["type"]) != `"error"` {
				t.Fatal("Claude envelope was lost", w.Body.String())
			}
			var failure map[string]any
			_ = json.Unmarshal(body["error"], &failure)
			if isGeminiPath(path) && failure["status"] != "RESOURCE_EXHAUSTED" {
				t.Fatal("Gemini envelope was lost", failure)
			}
		})
	}
}
