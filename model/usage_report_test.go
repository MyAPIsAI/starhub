package model

import (
	"context"
	"testing"
)

func TestUsageReportExactMoneyAndSharedFilters(t *testing.T) {
	newTestDB(t)
	entries := []Log{
		{UserID: 1, TokenID: 2, Model: "actual", RequestedModel: "auto", RequestGroup: "old-group", ActualVendor: "old-vendor", CallType: "responses", RequestMode: "stream", CreatedAt: 3601, Quota: 1, QuotaRemainderNano: 1, PromptTokens: 7, CompletionTokens: 2, Status: 1},
		{UserID: 1, TokenID: 2, Model: "actual", RequestedModel: "auto", RequestGroup: "old-group", ActualVendor: "old-vendor", CallType: "responses", RequestMode: "stream", CreatedAt: 7199, Quota: 1, QuotaRemainderNano: 2, PromptTokens: 3, CompletionTokens: 1, Status: 3},
		{UserID: 2, Model: "foreign", CreatedAt: 4000, Quota: 999},
		{UserID: 1, Model: "boundary", CreatedAt: 7200, Quota: 999},
	}
	if err := DB.Create(&entries).Error; err != nil {
		t.Fatal(err)
	}
	filter := LogFilters{UserID: 1, From: 3600, Until: 7200, Group: "old-group", Vendor: "old-vendor", CallType: "responses", RequestMode: "stream", TokenID: 2}
	for _, dimension := range []string{"hour", "day", "model", "token", "group", "vendor", "call_type", "request_mode"} {
		result, err := ReadUsageReport(context.Background(), filter, dimension)
		if err != nil {
			t.Fatal(err)
		}
		if result.Total.Requests != 2 || result.Total.AmountNano != "4003" || result.Total.InputTokens != "10" || result.Total.Cancelled != 1 || len(result.Rows) != 1 {
			t.Fatalf("%s: %+v", dimension, result)
		}
	}
	_, total, _, err := ListFilteredLogs(context.Background(), filter, 1, 20)
	if err != nil || total != 2 {
		t.Fatalf("details diverged: %d %v", total, err)
	}
	filter.Group = "new-group"
	empty, err := ReadUsageReport(context.Background(), filter, "group")
	if err != nil || empty.Total.Requests != 0 || empty.Total.AmountNano != "0" {
		t.Fatalf("invalid empty: %+v %v", empty, err)
	}
	if _, err := ReadUsageReport(context.Background(), filter, "injected SQL"); err == nil {
		t.Fatal("invalid dimension accepted")
	}
}
