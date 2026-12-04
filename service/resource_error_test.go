package service

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestResourceDiagnosticsAreBoundedAndCannotLeakBodies(t *testing.T) {
	for _, tc := range []struct{ body, code, field string }{
		{`{"error":{"code":"invalid_metadata","field":"attempts[0].routing_trace","message":"provider-private"}}`, "invalid_metadata", "attempts[0].routing_trace"},
		{`{"code":"secret-api-key","field":"attempts[0].secret-value","message":"provider-private"}`, "", ""},
		{`{"code":"invalid_metadata","message":"` + strings.Repeat("x", 9000) + `"}`, "", ""},
		{`{"error":"provider-private"}`, "", ""},
	} {
		err := resourceResponseError(&http.Response{StatusCode: 400, Header: http.Header{"X-Request-Id": {"0123456789abcdef0123456789abcdef"}}, Body: io.NopCloser(strings.NewReader(tc.body))})
		var diagnostic *resourceDiagnosticError
		var status resourceHTTPError
		if !errors.As(err, &diagnostic) || diagnostic.Code != tc.code || diagnostic.Field != tc.field || !errors.As(err, &status) || int(status) != 400 {
			t.Fatalf("diagnostic=%+v error=%v", diagnostic, err)
		}
		if strings.Contains(err.Error(), "provider-private") || strings.Contains(err.Error(), "secret-api-key") || len(err.Error()) > 200 {
			t.Fatal("untrusted body leaked", err)
		}
	}
}
