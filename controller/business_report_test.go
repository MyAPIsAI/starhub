package controller

import (
	"math/big"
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

func TestBusinessDashboardHistoricalAggregation(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "dashboard-a", common.RoleUser, 0)
	b := newUser(t, "dashboard-b", common.RoleUser, 0)
	logs := []model.Log{
		{UserID: a.ID, CreatedAt: 86400, Status: 1, RequestGroup: "pro", ActualVendor: "Vendor A", CallType: "chat", Model: "model-a", Quota: 4503599627371, QuotaRemainderNano: 1},
		{UserID: b.ID, CreatedAt: 172799, Status: 2, RequestGroup: "pro", ActualVendor: "Vendor B", CallType: "image", Model: "model-b", QuotaRemainderNano: 2},
		{UserID: b.ID, CreatedAt: 172800, Status: 3, Model: "model-b", QuotaRemainderNano: 3},
		{UserID: a.ID, CreatedAt: 259200, Status: 1, Quota: 100},
		{UserID: a.ID, CreatedAt: 86399, Status: 1, Quota: 100},
		{UserID: 0, CreatedAt: 86400, Status: 1, Quota: 100},
	}
	if err := model.DB.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	var report model.BusinessReport
	decodeData(t, call(BusinessReport, testRequest{target: "/api/business-report?from=86400&until=259200", userID: a.ID, role: common.RoleAdmin}), &report)
	if report.CollectedNano != "9007199254742006" || report.ActiveAccounts != 2 || report.ConsumingAccounts != 2 || report.Usage.Requests != 3 || report.Usage.Success != 1 || report.Usage.Failed != 1 || report.Usage.Cancelled != 1 {
		t.Fatalf("invalid dashboard totals: %+v", report)
	}
	if len(report.Usage.Trend) != 2 || report.Usage.Trend[0].Day != "1970-01-02" || report.Usage.Trend[0].Group != "pro" || report.Usage.Trend[0].AmountNano != "9007199254742003" || report.Usage.Trend[1].Group != "" || report.Usage.Trend[1].AmountNano != "3" {
		t.Fatalf("invalid historical trend: %+v", report.Usage.Trend)
	}
	for _, dimension := range [][]model.BusinessAmount{report.Usage.Groups, report.Usage.Vendors, report.Usage.CallTypes, report.Usage.Models} {
		total := new(big.Int)
		for _, row := range dimension {
			value, ok := new(big.Int).SetString(row.AmountNano, 10)
			if !ok {
				t.Fatalf("invalid exact money: %+v", row)
			}
			total.Add(total, value)
		}
		if total.String() != report.CollectedNano {
			t.Fatalf("dimension total mismatch: %+v", dimension)
		}
	}
	var empty model.BusinessReport
	decodeData(t, call(BusinessReport, testRequest{target: "/api/business-report?from=300000&until=400000", userID: a.ID, role: common.RoleRoot}), &empty)
	if empty.Usage.Requests != 0 || empty.CollectedNano != "0" || empty.Usage.Trend == nil || empty.Usage.Groups == nil || empty.Usage.Models == nil {
		t.Fatalf("invalid empty dashboard: %+v", empty)
	}
}
