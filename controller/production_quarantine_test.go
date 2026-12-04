package controller

import (
	"starhub/common"
	"testing"
)

func TestProductionQuarantineRequiresRoot(t *testing.T) {
	newTestDB(t)
	for _, role := range []int{common.RoleUser, common.RoleAdmin} {
		if response := call(GetProductionQuarantine, testRequest{target: "/api/production/quarantine", role: role, userID: 1}); response.Code != 403 {
			t.Fatal(response.Code)
		}
		if response := call(RequeueProductionQuarantine, testRequest{target: "/api/production/quarantine/requeue", method: "POST", role: role, userID: 1, body: `{"attempt_ids":["x"]}`}); response.Code != 403 {
			t.Fatal(response.Code)
		}
	}
	if response := call(GetProductionQuarantine, testRequest{target: "/api/production/quarantine", role: common.RoleRoot, userID: 1}); response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	if response := call(RequeueProductionQuarantine, testRequest{target: "/api/production/quarantine/requeue", method: "POST", role: common.RoleRoot, userID: 1, body: `{"attempt_ids":["missing"]}`}); response.Code != 409 {
		t.Fatal(response.Code)
	}
}
