package controller

import (
	"testing"

	"starhub/common"
)

func TestRoutingObservationRequiresAdministrator(t *testing.T) {
	newTestDB(t)
	for _, role := range []int{0, 1, 5, 99, 101} {
		expectStatus(t, call(ResourceRoutingStatus, testRequest{target: "/api/resource/routing-status", role: role}), 403)
	}
	for _, role := range []int{common.RoleAdmin, common.RoleRoot} {
		rr := call(ResourceRoutingStatus, testRequest{target: "/api/resource/routing-status", role: role})
		expectStatus(t, rr, 200)
		if rr.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("observations must not be publicly cached")
		}
		var data map[string]any
		decodeData(t, rr, &data)
		if _, ok := data["loaded_snapshot"]; !ok {
			t.Fatal("loaded process observation is missing")
		}
	}
}
