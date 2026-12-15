package web

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestPageSecurityHeadersOnConsoleResponses(t *testing.T) {
	handler := serveConsole(http.NotFoundHandler(), fstest.MapFS{
		"index.html":       {Data: []byte("SPA")},
		"assets/app.js":    {Data: []byte("console")}, //nolint:gosec
		"favicon.svg":      {Data: []byte("<svg/>")},
		"licenses/LICENSE": {Data: []byte("Apache License")},
	})
	for _, target := range []string{"/", "/models/glm-5.2", "/assets/app.js", "/favicon.svg", "/licenses/LICENSE"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
		if w.Code != http.StatusOK {
			t.Fatalf("%s: status=%d", target, w.Code)
		}
		if got := w.Header().Get("X-Frame-Options"); got != "DENY" {
			t.Fatalf("%s: X-Frame-Options=%q", target, got)
		}
		if got := w.Header().Get("Referrer-Policy"); got != "strict-origin-when-cross-origin" {
			t.Fatalf("%s: Referrer-Policy=%q", target, got)
		}
		if got := w.Header().Get("Permissions-Policy"); got == "" {
			t.Fatalf("%s: missing Permissions-Policy", target)
		}
		if got := w.Header().Get("Content-Security-Policy"); got != consoleCSP {
			t.Fatalf("%s: Content-Security-Policy=%q", target, got)
		}
		if got := w.Header().Get("Strict-Transport-Security"); got != "" {
			t.Fatalf("%s: HSTS leaked on plain HTTP: %q", target, got)
		}
	}
}

func TestPageSecurityHeadersSkipAPITraffic(t *testing.T) {
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := w.Header().Get("X-Frame-Options"); got != "" {
			t.Fatalf("API response must not inherit page headers: %q", got)
		}
		w.WriteHeader(http.StatusOK)
	})
	handler := serveConsole(api, fstest.MapFS{"index.html": {Data: []byte("SPA")}})
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/user/login", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("api status=%d", w.Code)
	}
}

func TestStrictTransportSecurityOnlyOverHTTPS(t *testing.T) {
	tlsReq := httptest.NewRequest(http.MethodGet, "/models", nil)
	tlsReq.TLS = &tls.ConnectionState{}
	if !isHTTPSRequest(tlsReq) {
		t.Fatal("direct TLS request not detected as HTTPS")
	}
	w := httptest.NewRecorder()
	pageSecurityHeaders(w, tlsReq)
	if got := w.Header().Get("Strict-Transport-Security"); got != "max-age=31536000" {
		t.Fatalf("HSTS over TLS: %q", got)
	}

	plainReq := httptest.NewRequest(http.MethodGet, "/models", nil)
	if isHTTPSRequest(plainReq) {
		t.Fatal("plain HTTP request detected as HTTPS")
	}
	w = httptest.NewRecorder()
	pageSecurityHeaders(w, plainReq)
	if got := w.Header().Get("Strict-Transport-Security"); got != "" {
		t.Fatalf("HSTS over plain HTTP: %q", got)
	}
}

func TestForwardedProtoHTTPSRequiresTrustedProxy(t *testing.T) {
	proxied := httptest.NewRequest(http.MethodGet, "/models", nil)
	proxied.RemoteAddr = "10.0.0.9:4444"
	proxied.Header.Set("X-Forwarded-Proto", "https")
	if isHTTPSRequest(proxied) {
		t.Fatal("untrusted peer spoofed HTTPS via X-Forwarded-Proto")
	}
}
