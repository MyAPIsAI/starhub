package controller

import (
	"starhub/common"
	"testing"
)

func TestQualityContractPublicationPermissions(t *testing.T) {
	newTestDB(t)
	expectStatus(t, call(QualityContractPublication, testRequest{target: "/api/quality-contracts", role: common.RoleAdmin}), 403)
	expectStatus(t, call(QualityContractPublication, testRequest{target: "/api/quality-contracts", role: common.RoleRoot}), 200)
	expectStatus(t, call(QualityContractPublication, testRequest{target: "/api/quality-contracts", method: "POST", role: common.RoleRoot, body: `{"group":"g"}`}), 400)
}
