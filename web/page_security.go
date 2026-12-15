package web

import (
	"net/http"

	"starhub/config"
	"starhub/middleware"
)

// consoleCSP restricts the console to same-origin scripts, styles and
// connections. Inline style attributes stay allowed because React sets
// them extensively; data: and blob: images cover generated previews and
// QR codes. No external font or script origins are used by the bundle.
const consoleCSP = "default-src 'self'; script-src 'self'; " +
	"style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
	"font-src 'self' data:; connect-src 'self'; object-src 'none'; " +
	"base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

// isHTTPSRequest reports whether the console is being served over HTTPS:
// directly (r.TLS), behind a trusted reverse proxy, or because the operator
// pinned the deployment as HTTPS-only (STARHUB_COOKIE_SECURE /
// force_secure_cookie imply the public entry is HTTPS).
func isHTTPSRequest(r *http.Request) bool {
	return r.TLS != nil || config.ForceSecureCookie() || middleware.ForwardedProtoHTTPS(r)
}

// pageSecurityHeaders applies browser security headers to console pages,
// static assets and license files. API and relay traffic never reaches
// this path (serveConsole routes it elsewhere), so streaming responses
// stay untouched. HSTS is only sent when the deployment is actually
// HTTPS: browsers ignore it over plain HTTP anyway, and emitting it from
// an HTTP-only entry would be misleading evidence in security reviews.
func pageSecurityHeaders(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
	h.Set("Content-Security-Policy", consoleCSP)
	if isHTTPSRequest(r) {
		h.Set("Strict-Transport-Security", "max-age=31536000")
	}
}
