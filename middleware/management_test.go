package middleware

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestManagementSecurityHeadersAndCrossOrigin(t *testing.T) {
	handler := ManagementSecurity(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// Same-origin / non-browser management request is allowed and gets security headers.
	okReq := httptest.NewRequest(http.MethodPost, "http://starhub.local/api/user/self", nil)
	okRR := httptest.NewRecorder()
	handler.ServeHTTP(okRR, okReq)
	if okRR.Code != http.StatusOK {
		t.Fatalf("non-browser management POST status = %d, want 200", okRR.Code)
	}
	if got := okRR.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
	if got := okRR.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
	}

	// Cross-site browser POST to /api is rejected with 403.
	csrfReq := httptest.NewRequest(http.MethodPost, "http://starhub.local/api/user/self", nil)
	csrfReq.Header.Set("Sec-Fetch-Site", "cross-site")
	csrfReq.Header.Set("Origin", "https://evil.example")
	csrfRR := httptest.NewRecorder()
	handler.ServeHTTP(csrfRR, csrfReq)
	if csrfRR.Code != http.StatusForbidden {
		t.Fatalf("cross-site management POST status = %d, want 403", csrfRR.Code)
	}

	// Relay paths are not subject to ManagementSecurity headers or CSRF rejection.
	relayReq := httptest.NewRequest(http.MethodPost, "http://starhub.local/v1/chat/completions", nil)
	relayReq.Header.Set("Sec-Fetch-Site", "cross-site")
	relayReq.Header.Set("Origin", "https://app.example")
	relayRR := httptest.NewRecorder()
	handler.ServeHTTP(relayRR, relayReq)
	if relayRR.Code != http.StatusOK {
		t.Fatalf("relay POST status = %d, want 200", relayRR.Code)
	}
	if got := relayRR.Header().Get("Cache-Control"); got != "" {
		t.Fatalf("expected empty Cache-Control on relay path, got %q", got)
	}
}

func TestSecureSessionCookie(t *testing.T) {
	plainReq := httptest.NewRequest(http.MethodGet, "http://starhub.local/api/user/self", nil)
	if SecureSessionCookie(plainReq) {
		t.Fatal("expected SecureSessionCookie=false on plain HTTP with default config")
	}

	tlsReq := httptest.NewRequest(http.MethodGet, "https://starhub.local/api/user/self", nil)
	tlsReq.TLS = &tls.ConnectionState{}
	if !SecureSessionCookie(tlsReq) {
		t.Fatal("expected SecureSessionCookie=true when request has TLS state")
	}
}
