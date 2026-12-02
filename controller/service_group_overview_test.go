package controller

import (
	"testing"

	"starhub/common"
)

func TestServiceGroupOverviewRequiresAdministrator(t *testing.T) {
	newTestDB(t)
	for _, role := range []int{0, 1, 5, 99, 101} {
		expectStatus(t, call(GetServiceGroupCatalog, testRequest{method: "GET", target: "/api/service-group/configuration?overview=1", role: role}), 403)
	}
	for _, role := range []int{common.RoleAdmin, common.RoleRoot} {
		response := call(GetServiceGroupCatalog, testRequest{method: "GET", target: "/api/service-group/configuration?overview=1", role: role})
		expectStatus(t, response, 200)
		if response.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("overview must not be cached publicly")
		}
		var data struct {
			Overview map[string]struct {
				BoundKeys int64 `json:"bound_keys"`
			} `json:"overview"`
		}
		decodeData(t, response, &data)
		if _, ok := data.Overview["default"]; !ok {
			t.Fatal("configured legacy group missing from overview")
		}
	}
}
