package controller

import (
	"net/http/httptest"
	"starhub/common"
	"testing"
)

func TestRelayHeadersFollowFinalAttemptAndFailure(t *testing.T) {
	for _, status := range []int{200, 400, 503} {
		w := httptest.NewRecorder()
		sw := newStatusWriter(w)
		common.SetRelayRouteHeaders(sw.Header(), "first", "first-vendor", false)
		common.SetRelayRouteHeaders(sw.Header(), "second", "second-vendor", true)
		sw.WriteHeader(status)
		if status == 200 {
			if w.Header().Get("X-Actual-Model") != "second" || w.Header().Get("X-Model-Vendor") != "second-vendor" || w.Header().Get("X-Fallback") != "true" || w.Header().Get("X-MyAPIs-Actual-Model") != "second" {
				t.Fatal(w.Header())
			}
		} else {
			for _, name := range common.RelayRouteHeaderNames {
				if w.Header().Get(name) != "" {
					t.Fatalf("failed response retained %s", name)
				}
			}
		}
	}
}
