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

func TestQualityUnitDailyDetailsAndRawPresentationBuckets(t *testing.T) {
	newTestDB(t)
	for index, tokens := range []int64{2000, 2001, 32000, 32001, 0} {
		first := int64((index + 1) * 100)
		entry := Log{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, UpstreamAttempts: 1, CreatedAt: 86410 + int64(index), Status: 1, RequestMode: "stream", FirstContentMS: &first, PromptTokens: tokens, UsageSource: "upstream"}
		if index == 4 {
			entry.UsageSource = "unknown"
		}
		if err := DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, entry := range []Log{
		{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, UpstreamAttempts: 1, CreatedAt: 86420, Status: 1, RequestMode: "nonstream"},
		{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, UpstreamAttempts: 1, CreatedAt: 86421, Status: 2, HTTPStatus: 502},
		{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, UpstreamAttempts: 1, CreatedAt: 172810, Status: 3, ErrorCode: "ignored_for_cancellation"},
		{UserID: 1, Model: "actual", RequestGroup: "frozen", CreatedAt: 86422},
		{UserID: 1, Model: "actual", RequestGroup: "frozen", RequestObserved: true, CreatedAt: 86423},
		{UserID: 2, Model: "foreign", CreatedAt: 86424},
		{UserID: 1, Model: "outside", CreatedAt: 259200},
	} {
		if err := DB.Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
	}
	report, err := ReadQualityReport(context.Background(), LogFilters{UserID: 1, From: 86400, Until: 259200})
	if err != nil {
		t.Fatal(err)
	}
	if len(report.Rows) != 1 {
		t.Fatalf("unexpected scope: %+v", report.Rows)
	}
	row := report.Rows[0]
	detail := row.Detail
	if row.Requests != 8 || row.Success != 6 || row.Historical != 1 || row.Rejected != 1 || detail.Schema != "quality_unit_detail_v1" {
		t.Fatalf("unexpected scope totals: %+v", row)
	}
	for index, expected := range []struct {
		count int
		p95   int64
	}{{1, 100}, {2, 300}, {1, 400}, {1, 500}} {
		bucket := detail.Buckets[index]
		if bucket.Samples != expected.count || bucket.P95MS == nil || *bucket.P95MS != expected.p95 {
			t.Fatalf("presentation bucket %d: %+v", index, bucket)
		}
	}
	if row.Buckets[1].Samples != 2 || *row.Buckets[1].P95MS != 200 {
		t.Fatalf("legacy boundaries changed: %+v", row.Buckets)
	}
	if len(detail.Days) != 2 || detail.Days[0].Date != "1970-01-02" || detail.Days[0].Requests != 7 || detail.Days[0].Success != 6 || detail.Days[0].ShortSamples != 1 || *detail.Days[0].ShortP95MS != 100 || detail.Days[1].Date != "1970-01-03" || detail.Days[1].Requests != 1 || detail.Days[1].Success != 0 || detail.Days[1].ShortP95MS != nil {
		t.Fatalf("daily attribution: %+v", detail.Days)
	}
	if len(detail.Errors) != 2 || detail.Errors[0].Code != "HTTP 502" || detail.Errors[0].Count != 1 || detail.Errors[1].Code != "cancelled" || detail.Errors[1].Count != 1 {
		t.Fatalf("error distribution: %+v", detail.Errors)
	}
}
