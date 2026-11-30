package controller

import (
	"starhub/common"
	"starhub/model"
	"strings"
	"testing"
)

func TestUsageReportOwnershipValidationAndCSV(t *testing.T) {
	newTestDB(t)
	alice := newUser(t, "report-alice", common.RoleAdmin, 0)
	bob := newUser(t, "report-bob", common.RoleUser, 0)
	for _, id := range []int64{alice.ID, bob.ID} {
		if err := model.DB.Create(&model.Log{UserID: id, Model: "=formula", RequestGroup: "frozen", CreatedAt: 100, Quota: 1, QuotaRemainderNano: 1}).Error; err != nil {
			t.Fatal(err)
		}
	}
	target := "/api/user/usage-report?from=1&until=200&dimension=model&group=frozen"
	var report model.UsageReport
	decodeData(t, call(UserUsageReport, testRequest{target: target, userID: alice.ID, role: common.RoleAdmin}), &report)
	if report.Total.Requests != 1 || report.Total.AmountNano != "2001" {
		t.Fatalf("wrong scope: %+v", report)
	}
	csv := call(UserUsageReport, testRequest{target: target + "&format=csv", userID: alice.ID, role: common.RoleAdmin})
	if csv.Code != 200 || !strings.Contains(csv.Body.String(), "'=formula") || !strings.Contains(csv.Body.String(), "2001") {
		t.Fatal(csv.Body.String())
	}
	details := call(UserUsageReport, testRequest{target: target + "&format=requests_csv", userID: alice.ID, role: common.RoleAdmin})
	if details.Code != 200 || strings.Count(details.Body.String(), "'=formula") != 1 || !strings.Contains(details.Body.String(), "2001") {
		t.Fatal(details.Body.String())
	}
	for _, query := range []string{"from=2&until=1", "from=-1&until=2", "from=0&until=9999999999", "dimension=SQL", "token_id=bad", "status=bad"} {
		rr := call(UserUsageReport, testRequest{target: "/api/user/usage-report?" + query, userID: alice.ID, role: common.RoleUser})
		if rr.Code != 400 {
			t.Fatalf("accepted %s: %d", query, rr.Code)
		}
	}
}
