package controller

import (
	"context"
	"starhub/common"
	"starhub/model"
	"testing"
	"time"
)

func TestBusinessThroughputWindowAndAccess(t *testing.T) {
	newTestDB(t)
	user := newUser(t, "throughput", common.RoleUser, 0)
	logs := []model.Log{
		{UserID: user.ID, CreatedAt: 119, PromptTokens: 1000},
		{UserID: user.ID, CreatedAt: 120, PromptTokens: 10, CompletionTokens: 5},
		{UserID: user.ID, CreatedAt: 179, PromptTokens: 20, CompletionTokens: 5, Status: 2},
		{UserID: user.ID, CreatedAt: 180, PromptTokens: 999},
		{UserID: 0, CreatedAt: 150, PromptTokens: 999},
	}
	if err := model.DB.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	result, err := model.ReadBusinessThroughput(context.Background(), 120, 180, time.Unix(180, 0))
	if err != nil {
		t.Fatal(err)
	}
	if result.RealtimeRPM != 2 || result.RealtimeTPM != 40 || result.PeakRPM != 2 || result.PeakTPM != 40 || result.PeakRPMAt == nil || *result.PeakRPMAt != 120 {
		t.Fatalf("invalid boundaries: %+v", result)
	}
	for _, role := range []int{common.RoleUser, 5} {
		if rr := call(BusinessThroughput, testRequest{target: "/api/business-throughput?from=120&until=180", role: role}); rr.Code != 403 {
			t.Fatal("non-admin admitted")
		}
	}
	if rr := call(BusinessThroughput, testRequest{target: "/api/business-throughput?from=180&until=120", role: common.RoleAdmin}); rr.Code != 400 {
		t.Fatal("invalid window admitted")
	}
	var response model.BusinessThroughput
	decodeData(t, call(BusinessThroughput, testRequest{target: "/api/business-throughput?from=120&until=180", role: common.RoleRoot}), &response)
	if response.PeakRPM != 2 {
		t.Fatalf("invalid API throughput: %+v", response)
	}
}

func TestUsageDayTokenPreservesOwnershipAndExactMoney(t *testing.T) {
	newTestDB(t)
	a := newUser(t, "trend-a", common.RoleUser, 0)
	b := newUser(t, "trend-b", common.RoleUser, 0)
	if err := model.DB.Create(&[]model.Log{
		{UserID: a.ID, TokenID: 1, CreatedAt: 100, Quota: 1, QuotaRemainderNano: 3},
		{UserID: a.ID, TokenID: 2, CreatedAt: 101, Quota: 2, QuotaRemainderNano: 7},
		{UserID: b.ID, TokenID: 1, CreatedAt: 100, Quota: 999},
	}).Error; err != nil {
		t.Fatal(err)
	}
	var report model.UsageReport
	decodeData(t, call(UserUsageReport, testRequest{target: "/api/user/usage-report?from=0&until=86400&dimension=day_token", userID: a.ID, role: common.RoleRoot}), &report)
	if len(report.Rows) != 2 || report.Rows[0].Value != "1970-01-01/1" || report.Rows[0].AmountNano != "2003" || report.Total.Requests != 2 || report.Total.AmountNano != "6010" {
		t.Fatalf("invalid account trend: %+v", report)
	}
}
