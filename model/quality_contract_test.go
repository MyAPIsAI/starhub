package model

import (
	"errors"
	"testing"
	"time"
)

func TestQualityContractImmutableScopeVersionsAndAccounting(t *testing.T) {
	newTestDB(t)
	ctx := t.Context()
	now := time.Unix(100, 0)
	if err := DB.Create(&ServiceGroupConfig{GroupID: "g", Enabled: true, Multiplier: "1"}).Error; err != nil {
		t.Fatal(err)
	}
	target := int64(900000)
	latency := int64(100)
	c := QualityContract{GroupID: "g", EffectiveFrom: 100, EffectiveUntil: 200, SuccessRatePPM: &target, P95LatencyMS: &latency, MinimumSamples: 1, Model: "m", RequestMode: "stream"}
	published, err := PublishQualityContract(ctx, c, 0, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = PublishQualityContract(ctx, c, 0, now); !errors.Is(err, ErrQualityContractConflict) {
		t.Fatalf("stale version: %v", err)
	}
	if _, err = PublishQualityContract(ctx, c, 1, now); !errors.Is(err, ErrQualityContractConflict) {
		t.Fatalf("overlap: %v", err)
	}
	c.EffectiveFrom = 200
	c.EffectiveUntil = 300
	c.SuccessRatePPM = nil
	if _, err = PublishQualityContract(ctx, c, 1, now); err != nil {
		t.Fatal(err)
	}
	c.EffectiveFrom = 99
	if _, err = PublishQualityContract(ctx, c, 2, now); err == nil {
		t.Fatal("retroactive contract accepted")
	}
	for _, l := range []Log{{UserID: 1, RequestGroup: "g", Model: "m", RequestMode: "stream", CreatedAt: 100, RequestObserved: true, UpstreamAttempts: 1, Status: 1, DurationMs: 50}, {UserID: 2, RequestGroup: "g", Model: "m", RequestMode: "stream", CreatedAt: 100, RequestObserved: true, UpstreamAttempts: 1, Status: 2}, {UserID: 1, RequestGroup: "g", Model: "m", RequestMode: "nonstream", CreatedAt: 100, RequestObserved: true, UpstreamAttempts: 1, Status: 2}, {UserID: 1, RequestGroup: "g", Model: "m", RequestMode: "stream", CreatedAt: 200, RequestObserved: true, UpstreamAttempts: 1, Status: 2}} {
		if err := DB.Create(&l).Error; err != nil {
			t.Fatal(err)
		}
	}
	report, err := ReadQualityContracts(ctx, 1, 1, 300)
	if err != nil || len(report.Rows) != 2 {
		t.Fatalf("report: %+v %v", report, err)
	}
	a, b := report.Rows[0], report.Rows[1]
	if a.Contract.ID != published.ID || a.SuccessState != "pass" || a.DurationState != "pass" || a.Requests != 1 || b.Requests != 1 || b.SuccessState != "unconfigured" {
		t.Fatalf("wrong scoped observations: %+v", report)
	}
	var head QualityContractHead
	DB.First(&head, "group_id = ?", "g")
	if head.Revision != 2 {
		t.Fatalf("failed publication advanced revision: %+v", head)
	}
}
