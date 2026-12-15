package middleware

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"starhub/model"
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
			// Anonymous requests report a distinct code so clients can tell
			// "send a key" apart from "the key is wrong".
			if !strings.HasPrefix(path, "/v1beta/") && !strings.Contains(w.Body.String(), "missing_api_key") {
				t.Fatalf("missing key not reported distinctly: %s", w.Body)
			}
		}
	}
}

func TestInvalidAPIKeyContract(t *testing.T) {
	if err := model.InitDB(filepath.Join(t.TempDir(), "auth-contract.db")); err != nil {
		t.Fatalf("init db: %v", err)
	}
	t.Cleanup(func() { _ = model.CloseDB() })
	for _, path := range []string{"/v1/models", "/v1/chat/completions"} {
		r := httptest.NewRequest(http.MethodPost, path, nil)
		r.Header.Set("Authorization", "Bearer sk-not-a-real-key")
		w := httptest.NewRecorder()
		TokenAuth(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("unknown key admitted") })).ServeHTTP(w, r)
		if w.Code != http.StatusUnauthorized || !strings.Contains(w.Body.String(), "invalid_api_key") {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body)
		}
		if strings.Contains(w.Body.String(), "missing_api_key") {
			t.Fatalf("%s: presented key misclassified as missing: %s", path, w.Body)
		}
	}
}
