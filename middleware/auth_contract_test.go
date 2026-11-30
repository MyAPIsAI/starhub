package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMissingAPIKeyContract(t *testing.T) {
	for _, path := range []string{"/v1/models", "/v1/chat/completions", "/v1/responses", "/v1/messages", "/v1beta/models", "/v1beta/models/fixture:generateContent"} {
		for _, value := range []string{"", "Bearer ", "Basic invalid"} {
			r := httptest.NewRequest(http.MethodPost, path, nil)
			r.Header.Set("Authorization", value)
			w := httptest.NewRecorder()
			TokenAuth(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("missing key admitted") })).ServeHTTP(w, r)
			if w.Code != http.StatusUnauthorized || strings.Contains(w.Body.String(), "missing_bearer_key") {
				t.Fatalf("%s: %d %s", path, w.Code, w.Body)
			}
			if !strings.HasPrefix(path, "/v1beta/") && !strings.Contains(w.Body.String(), "invalid_api_key") {
				t.Fatalf("missing common error code: %s", w.Body)
			}
		}
	}
}
