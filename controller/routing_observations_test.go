package controller

import (
	"starhub/common"
	"testing"
)

func TestRoutingObservationsPermissionsAndFleetRevision(t *testing.T) {
	newTestDB(t)
	for _, handler := range []func(){func() {
		expectStatus(t, call(RoutingResourceWindow, testRequest{target: "/", role: common.RoleUser}), 403)
	}, func() {
		expectStatus(t, call(RoutingTierComparisons, testRequest{target: "/", role: common.RoleUser}), 403)
	}} {
		handler()
	}
	req := testRequest{target: "/api/resource/routing-fleet", method: "PUT", role: common.RoleAdmin, body: `{"expected_revision":0,"expected":["boot"],"heartbeat_seconds":30,"load_lag_seconds":60}`}
	expectStatus(t, call(RoutingFleet, req), 403)
	req.role = common.RoleRoot
	expectStatus(t, call(RoutingFleet, req), 200)
	expectStatus(t, call(RoutingFleet, req), 409)
}
