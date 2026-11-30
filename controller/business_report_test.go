package controller

import (
	"starhub/common"
	"starhub/model"
	"testing"
)

func TestBusinessReportDefinitionsAndAccess(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "business-a", common.RoleUser, 0)
	b := newUser(t, "business-b", common.RoleUser, 0)
	if err := model.DB.Model(a).UpdateColumn("created_at", 100).Error; err != nil {
		t.Fatal(err)
	}
	if err := model.DB.Create(&[]model.Log{{UserID: a.ID, CreatedAt: 100, Quota: 1, QuotaRemainderNano: 1}, {UserID: a.ID, CreatedAt: 101, Quota: 1, QuotaRemainderNano: 2}, {UserID: b.ID, CreatedAt: 100, Status: 2}, {UserID: b.ID, CreatedAt: 200, Quota: 100}}).Error; err != nil {
		t.Fatal(err)
	}
	target := "/api/business-report?from=1&until=200"
	for _, role := range []int{common.RoleUser, 5} {
		if rr := call(BusinessReport, testRequest{target: target, userID: a.ID, role: role}); rr.Code != 403 {
			t.Fatal("non-admin admitted")
		}
	}
	var report model.BusinessReport
	decodeData(t, call(BusinessReport, testRequest{target: target, userID: a.ID, role: common.RoleAdmin}), &report)
	if report.ActiveAccounts != 2 || report.NewAccounts != 1 || report.ConsumingAccounts != 1 || report.CollectedNano != "4003" || len(report.Rankings) != 1 || report.Rankings[0].Username != "business-a" || report.VerifiedPaymentsAvailable || report.VerifiedPayingAccounts != nil {
		t.Fatalf("invalid business facts: %+v", report)
	}
	if rr := call(BusinessReport, testRequest{target: target + "0000000", role: common.RoleAdmin}); rr.Code != 400 {
		t.Fatal("unbounded report accepted")
	}
}
