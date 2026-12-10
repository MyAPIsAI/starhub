package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

func TestStoredResponseMissingStatusConsistency(t *testing.T) {
	for _, status := range []int{http.StatusNotFound, http.StatusGone, http.StatusInternalServerError} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			newTestDB(t)
			previous := upstreamHTTPClient
			t.Cleanup(func() { upstreamHTTPClient = previous })
			upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
				response := func(code int, body string) *http.Response {
					return &http.Response{StatusCode: code, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}
				}
				if r.Method == http.MethodPost {
					return response(200, `{"id":"resp_missing","model":"gpt-4o","status":"incomplete","output":[],"usage":{"input_tokens":1,"output_tokens":1}}`), nil
				}
				return response(status, `{"error":{"code":"not_found"}}`), nil
			})}
			responsesTestChannel(t, "https://response-missing.test", 1)
			user := newUser(t, "missing-response", common.RoleUser, 1000000)
			token := mustToken(t, user.ID, 1000000)
			created := httptest.NewRecorder()
			responsesTestHandler().ServeHTTP(created, responsesTestRequest(token.PlaintextKey(), `{"model":"gpt-4o","input":"hello","store":true}`))
			if created.Code != http.StatusOK {
				t.Fatalf("create: %d %s", created.Code, created.Body)
			}
			for _, method := range []string{http.MethodGet, http.MethodDelete} {
				req := httptest.NewRequest(method, "/v1/responses/resp_missing", nil)
				req.SetPathValue("id", "resp_missing")
				req.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
				rr := httptest.NewRecorder()
				handler := RetrieveResponse
				auth := middleware.TokenReadOnlyAuth
				if method == http.MethodDelete {
					handler = DeleteResponse
					auth = middleware.TokenResponseControlAuth
				}
				auth(http.HandlerFunc(handler)).ServeHTTP(rr, req)
				want := http.StatusNotFound
				if status == http.StatusInternalServerError {
					want = http.StatusBadGateway
				}
				if rr.Code != want || (want == http.StatusNotFound && !strings.Contains(rr.Body.String(), "response_not_found")) {
					t.Fatalf("%s: %d %s", method, rr.Code, rr.Body)
				}
			}
			var ref model.ResponseReference
			if err := model.DB.Where("response_id = ?", "resp_missing").First(&ref).Error; err != nil || ref.DeletedAt != 0 {
				t.Fatalf("unconfirmed deletion changed local ownership: %+v %v", ref, err)
			}
		})
	}
}
