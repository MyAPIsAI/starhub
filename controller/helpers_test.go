package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
)

func TestDecodeJSONBody(t *testing.T) {
	var payload struct {
		Name string `json:"name"`
	}

	// Valid JSON decodes cleanly.
	r := httptest.NewRequest(http.MethodPost, "/api/test", strings.NewReader(`{"name":"starhub"}`))
	rr := httptest.NewRecorder()
	if !decodeJSONBody(rr, r, &payload) {
		t.Fatalf("expected valid JSON to decode, got status=%d body=%s", rr.Code, rr.Body.String())
	}
	if payload.Name != "starhub" {
		t.Fatalf("payload.Name = %q, want starhub", payload.Name)
	}

	// Malformed JSON returns 400 Bad Request.
	badReq := httptest.NewRequest(http.MethodPost, "/api/test", strings.NewReader(`{"name":`))
	badRR := httptest.NewRecorder()
	if decodeJSONBody(badRR, badReq, &payload) {
		t.Fatal("expected malformed JSON to fail decoding")
	}
	expectError(t, badRR, http.StatusBadRequest, "invalid request body")

	// Body exceeding the 1 MiB limit is truncated and fails decoding.
	oversized := `{"name":"` + strings.Repeat("a", (1<<20)+16) + `"}`
	bigReq := httptest.NewRequest(http.MethodPost, "/api/test", strings.NewReader(oversized))
	bigRR := httptest.NewRecorder()
	if decodeJSONBody(bigRR, bigReq, &payload) {
		t.Fatal("expected oversized JSON body to fail decoding")
	}
	expectError(t, bigRR, http.StatusBadRequest, "invalid request body")
}

func TestPathIDValidation(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/token/42", nil)
	req.SetPathValue("id", "42")
	rr := httptest.NewRecorder()
	id, ok := pathID(rr, req, "id")
	if !ok || id != 42 {
		t.Fatalf("pathID = (%d, %v), want (42, true)", id, ok)
	}

	for _, raw := range []string{"", "0", "-7", "abc"} {
		t.Run("invalid_"+raw, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/api/token/"+raw, nil)
			if raw != "" {
				r.SetPathValue("id", raw)
			}
			rec := httptest.NewRecorder()
			if got, ok := pathID(rec, r, "id"); ok || got != 0 {
				t.Fatalf("pathID(%q) = (%d, %v), want (0, false)", raw, got, ok)
			}
			expectError(t, rec, http.StatusBadRequest, "invalid id in path")
		})
	}
}

func TestRequestUserIDAndRoleHelpers(t *testing.T) {
	emptyReq := httptest.NewRequest(http.MethodGet, "/api/user/self", nil)
	if got := requestUserID(emptyReq); got != 0 {
		t.Fatalf("empty requestUserID = %d, want 0", got)
	}
	if got := requestRole(emptyReq); got != 0 {
		t.Fatalf("empty requestRole = %d, want 0", got)
	}

	ctx := common.WithValues(emptyReq.Context(), common.CtxUserID, int64(88), common.CtxRole, common.RoleAdmin)
	authReq := emptyReq.WithContext(ctx)
	if got := requestUserID(authReq); got != 88 {
		t.Fatalf("requestUserID = %d, want 88", got)
	}
	if got := requestRole(authReq); got != common.RoleAdmin {
		t.Fatalf("requestRole = %d, want %d", got, common.RoleAdmin)
	}
}
