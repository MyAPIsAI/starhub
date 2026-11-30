package controller

import (
	"starhub/common"
	"starhub/model"
	"testing"
)

func TestQualityReportAlwaysUsesAuthenticatedOwner(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "quality-a", common.RoleAdmin, 0)
	b := newUser(t, "quality-b", common.RoleUser, 0)
	for _, id := range []int64{a.ID, b.ID} {
		if err := model.DB.Create(&model.Log{UserID: id, Model: "fixture", RequestObserved: true, UpstreamAttempts: 1, CreatedAt: 100}).Error; err != nil {
			t.Fatal(err)
		}
	}
	var report model.QualityReport
	decodeData(t, call(UserQualityReport, testRequest{target: "/api/user/quality-report?from=1&until=200&user_id=" + itoa(b.ID), userID: a.ID, role: a.Role}), &report)
	if len(report.Rows) != 1 || report.Rows[0].Requests != 1 {
		t.Fatalf("scope %+v", report)
	}
	if rr := call(UserQualityReport, testRequest{target: "/?from=0&until=9999999999", userID: a.ID, role: a.Role}); rr.Code != 400 {
		t.Fatal(rr.Code)
	}
}
