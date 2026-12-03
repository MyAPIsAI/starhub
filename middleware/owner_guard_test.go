package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGuardSessionOwnerAllowsMissingOrMatchingHeader(t *testing.T) {
	// Missing header is allowed and stamps owner guard headers.
	r := httptest.NewRequest(http.MethodGet, "/api/user/self", nil)
	rr := httptest.NewRecorder()
	if !guardSessionOwner(rr, r, 42) {
		t.Fatal("expected missing expected-owner header to be allowed")
	}
	if got := rr.Header().Get("X-StarHub-Owner-Guard"); got != "v1" {
		t.Fatalf("X-StarHub-Owner-Guard = %q, want v1", got)
	}
	if got := rr.Header().Get("X-StarHub-User-ID"); got != "42" {
		t.Fatalf("X-StarHub-User-ID = %q, want 42", got)
	}

	// Exact matching header is allowed.
	r2 := httptest.NewRequest(http.MethodGet, "/api/user/self", nil)
	r2.Header.Set(expectedOwnerHeader, "42")
	rr2 := httptest.NewRecorder()
	if !guardSessionOwner(rr2, r2, 42) {
		t.Fatal("expected matching expected-owner header to be allowed")
	}
}

func TestGuardSessionOwnerRejectsMismatchAndMalformedHeaders(t *testing.T) {
	// Different user ID returns 409 Conflict.
	r := httptest.NewRequest(http.MethodPost, "/api/user/deactivate", nil)
	r.Header.Set(expectedOwnerHeader, "99")
	rr := httptest.NewRecorder()
	if guardSessionOwner(rr, r, 42) {
		t.Fatal("expected mismatched owner header to be rejected")
	}
	if rr.Code != http.StatusConflict || !strings.Contains(rr.Body.String(), "current account differs") {
		t.Fatalf("unexpected mismatch response: status=%d body=%s", rr.Code, rr.Body.String())
	}

	// Malformed, non-positive, non-canonical, or duplicate headers return 400 Bad Request.
	badCases := []struct {
		name   string
		values []string
	}{
		{name: "non_numeric", values: []string{"abc"}},
		{name: "zero", values: []string{"0"}},
		{name: "negative", values: []string{"-5"}},
		{name: "leading_zero", values: []string{"042"}},
		{name: "whitespace", values: []string{" 42 "}},
		{name: "duplicate_headers", values: []string{"42", "42"}},
	}
	for _, tc := range badCases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/user/deactivate", nil)
			for _, v := range tc.values {
				req.Header.Add(expectedOwnerHeader, v)
			}
			rec := httptest.NewRecorder()
			if guardSessionOwner(rec, req, 42) {
				t.Fatalf("case %s: expected invalid header to be rejected", tc.name)
			}
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("case %s: status = %d, want 400 (body %s)", tc.name, rec.Code, rec.Body.String())
			}
		})
	}
}
