package router

import (
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/model"
)

func TestRequestDiagnosticsSurviveProtocolEncoding(t *testing.T) {
	f := newPlaygroundFixture(t)
	for _, tc := range []struct{ path, body, code, stage string }{
		{"/v1/chat/completions", "{", "invalid_json", "validation"},
		{"/v1/messages", `{}`, "model_required", "validation"},
		{"/v1beta/models/playground-model:streamGenerateContent", `{}`, "unsupported_stream_format", "validation"},
	} {
		t.Run(tc.code+tc.path, func(t *testing.T) {
			r := httptest.NewRequest("POST", tc.path, strings.NewReader(tc.body))
			r.Header.Set("Authorization", "Bearer "+f.token.PlaintextKey())
			r.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			f.handler.ServeHTTP(w, r)
			if w.Code != 400 {
				t.Fatalf("response: %d %s", w.Code, w.Body)
			}
			var entry model.Log
			if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
				t.Fatal(err)
			}
			if entry.ErrorCode != tc.code || entry.FailureStage != tc.stage || entry.UpstreamAttempts != 0 || entry.Quota != 0 || strings.HasPrefix(entry.ErrorMessage, "Request did not complete.") {
				t.Fatalf("diagnostics: %+v", entry)
			}
			if strings.HasPrefix(tc.path, "/v1beta/") && !strings.Contains(w.Body.String(), `"code":400`) {
				t.Fatalf("Gemini wire format changed: %s", w.Body)
			}
		})
	}
	w := f.call("POST", f.path("chat/completions"), playgroundChatBody, f.session)
	var entry model.Log
	if err := model.DB.Where("request_id = ?", w.Header().Get("X-StarHub-Request-Id")).First(&entry).Error; err != nil {
		t.Fatal(err)
	}
	if w.Code != 403 || entry.ErrorCode != "playground_unlock_required" || f.hits.Load() != 0 {
		t.Fatalf("Playground diagnostics: %d %+v", w.Code, entry)
	}
}
