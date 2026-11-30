package model

import (
	"context"
	"testing"
)

func TestQualityReportObservedCoverageBucketsAndTargets(t *testing.T) {
	newTestDB(t)
	target := int64(950000)
	latency := int64(19)
	if err := DB.Create(&ServiceGroupConfig{GroupID: "frozen", Name: "Frozen", Enabled: true, Multiplier: "1", SLASuccessPPM: &target, SLAP95MS: &latency, SLARevision: 1, SLAUpdatedAt: 1}).Error; err != nil {
		t.Fatal(err)
	}
	for i := int64(1); i <= 20; i++ {
		entry := Log{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, UpstreamAttempts: 1, CreatedAt: 100, Status: 1, DurationMs: i, RequestMode: "stream", FirstContentMS: &i, PromptTokens: 1024, UsageSource: "upstream"}
		if i == 20 {
			entry.UpstreamAttempts = 2
		}
		if err := DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, entry := range []Log{{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, UpstreamAttempts: 1, Status: 3, CreatedAt: 100}, {UserID: 1, Model: "actual", RequestGroup: "frozen", CreatedAt: 100}, {UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, CreatedAt: 100}, {UserID: 2, Model: "foreign", CreatedAt: 100}, {UserID: 1, Model: "outside", CreatedAt: 200}} {
		if err := DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	report, err := ReadQualityReport(context.Background(), LogFilters{UserID: 1, From: 1, Until: 200})
	if err != nil {
		t.Fatal(err)
	}
	if len(report.Rows) != 1 {
		t.Fatalf("scope %+v", report)
	}
	row := report.Rows[0]
	if row.Requests != 21 || row.Success != 20 || row.Cancelled != 1 || row.Historical != 1 || row.Rejected != 1 || row.RetrySuccess != 1 || *row.DurationP95MS != 19 || row.Buckets[0].Samples != 20 || *row.Buckets[0].P95MS != 19 || row.Buckets[1].P95MS != nil || row.SuccessState != "pass" || row.DurationState != "pass" {
		t.Fatalf("wrong report %+v", row)
	}
	if err := DB.Model(&Log{}).Where("user_id = 1 AND status = 1").Update("usage_source", "unknown").Error; err != nil {
		t.Fatal(err)
	}
	report, err = ReadQualityReport(context.Background(), LogFilters{UserID: 1, From: 1, Until: 200})
	if err != nil || report.Rows[0].Buckets[4].Samples != 20 {
		t.Fatalf("unknown input treated as zero: %+v %v", report, err)
	}
}
