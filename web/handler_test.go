package web

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestConsoleForwardsNativeProtocolPaths(t *testing.T) {
	api := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte("native API"))
	})
	handler := serveConsole(api, fstest.MapFS{"index.html": {Data: []byte("SPA")}})
	for _, path := range []string{"/api/user/self", "/v1/responses", "/v1beta/models/x:generateContent", "/v1beta/models/x:streamGenerateContent?alt=sse"} {
		for _, method := range []string{http.MethodGet, http.MethodPost} {
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
			if rec.Code != http.StatusAccepted || rec.Body.String() != "native API" {
				t.Fatalf("embedded console intercepted %s %s: %d %s", method, path, rec.Code, rec.Body)
			}
		}
	}
	for _, path := range []string{"/v1beta-lookalike", "/console/playground", "/docs"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != 200 || rec.Body.String() != "SPA" {
			t.Fatalf("client route stopped serving SPA: %s %d %s", path, rec.Code, rec.Body)
		}
	}
}

func TestConsoleSourceMapsNeverFallBackToHTML(t *testing.T) {
	handler := serveConsole(http.NotFoundHandler(), fstest.MapFS{
		"index.html":        {Data: []byte("SPA")},
		"assets/app.js.map": {Data: []byte(`{"sourcesContent":["private source"]}`)},
	})
	for _, target := range []string{"/assets/app.js.map", "/assets/missing.js.map", "/missing.map"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, httptest.NewRequest(method, target, nil))
			if w.Code != http.StatusNotFound || w.Header().Get("Cache-Control") != "" || w.Header().Get("Content-Type") == "text/html; charset=utf-8" {
				t.Fatalf("source map %s %s: status=%d headers=%v", method, target, w.Code, w.Header())
			}
		}
	}
}

func TestConsoleModelDeepLinksKeepAssetErrors(t *testing.T) {
	handler := serveConsole(http.NotFoundHandler(), fstest.MapFS{"index.html": {Data: []byte("SPA")}})
	for _, target := range []string{"/models/glm-5.3", "/models/glm-5.2", "/models/vendor%2Fmodel.v1", "/models/vendor.map"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, httptest.NewRequest(method, target, nil))
			if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-cache" {
				t.Fatalf("deep link %s %s: %d", method, target, w.Code)
			}
		}
	}
	for _, target := range []string{"/assets/missing.js", "/assets/missing.css", "/missing.js"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
		if w.Code != http.StatusNotFound {
			t.Fatalf("missing asset %s: %d", target, w.Code)
		}
	}
}
