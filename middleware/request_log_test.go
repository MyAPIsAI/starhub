package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRequestLogOnlyObservesPlaygroundRelay(t *testing.T) {
	for _, action := range []string{"unlock", "status", "chat/completions", "responses", "messages", "gemini/generateContent", "gemini/streamGenerateContent", "gemini/fixture:generateContent", "gemini/fixture:streamGenerateContent", "gemini/unknown"} {
		t.Run(action, func(t *testing.T) {
			want := action != "unlock" && action != "status" && action != "gemini/unknown"
			req := httptest.NewRequest(http.MethodPost, "/api/playground/3/"+action, nil)
			if observesRelay(req) != want {
				t.Fatalf("relay observation mismatch for %s", action)
			}
			if !want {
				RequestLog(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if RequestObservation(r.Context()) != nil {
						t.Fatal("management request acquired a billing observation")
					}
				})).ServeHTTP(httptest.NewRecorder(), req)
			}
		})
	}
}
