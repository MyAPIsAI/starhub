package service

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"starhub/metric"
	"starhub/model"
)

func TestProductionRequestModesSurviveStagingAndProjection(t *testing.T) {
	resourceTestDB(t)
	metric.Reset()
	t.Cleanup(metric.Reset)
	now := time.Now().Truncate(time.Minute)
	metric.StartProduction(now.Add(-time.Minute))
	for i := 0; i < 3; i++ {
		s := metric.BeginRequest(metric.RequestMeta{Model: "nonstream"})
		a := s.BeginAttempt(1)
		a.SetRouteMetadata(metric.AttemptMetadata{Generation: "modes"})
		a.MarkSent()
		// No usage or first-content timing is required to establish the mode.
		outcome, status := metric.AttemptSuccess, 200
		if i == 2 {
			outcome, status = metric.AttemptUpstreamError, 503
		}
		s.EndAttempt(a, outcome, status)
		s.EndRequest(status)
	}
	if err := StageProductionTelemetry(); err != nil {
		t.Fatal(err)
	}
	if err := FlushProductionTelemetry(now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	stored, err := model.ReadProductionTelemetry(now.Unix(), now.Unix())
	if err != nil || len(stored) != 1 {
		t.Fatalf("stored=%+v err=%v", stored, err)
	}
	original := stored[0].Payload
	for _, cap := range []int{2000, 20000, 2000} {
		buckets, err := ProductionMetricBucketsScopeContext(context.Background(), now.Unix(), now.Unix(), now.Add(time.Minute), cap)
		if err != nil {
			t.Fatal(err)
		}
		rows := buckets[0]["models"].([]map[string]any)
		if len(rows) != 2 {
			t.Fatalf("unexpected rows: %+v", rows)
		}
		var parts []struct {
			Health *metric.ProductionHealth `json:"health"`
			Counts metric.ProductionCounts  `json:"production"`
		}
		if err := json.Unmarshal([]byte(rows[0]["speed_evidence_json"].(string)), &parts); err != nil {
			t.Fatal(err)
		}
		h := parts[0].Health
		want := metric.ProductionRequestModes{Schema: 1, Nonstream: 3}
		if h == nil || h.RequestModes == nil || *h.RequestModes != want || h.InputCap != cap || h.TTFTCount != 0 || h.TimingUnknown != 0 || h.FirstToken != 0 || h.FirstTokenMissing != 0 || h.StreamInterrupted != 0 || h.HTTP5xx != 1 || parts[0].Counts != (metric.ProductionCounts{N: 3, S: 2, F: 1}) {
			t.Fatalf("invalid projected health: %+v", h)
		}
		var markers []struct {
			Manifest struct {
				Entries []metric.ProductionEntry `json:"entries"`
			} `json:"production_manifest"`
		}
		if err := json.Unmarshal([]byte(rows[1]["speed_evidence_json"].(string)), &markers); err != nil {
			t.Fatal(err)
		}
		if rows[1]["coverage_status"] != "complete" || len(markers[0].Manifest.Entries) != 1 || !reflect.DeepEqual(h, markers[0].Manifest.Entries[0].Health) {
			t.Fatal("resource and coverage manifest use different health evidence")
		}
		rows[0]["speed_evidence_json"] = "mutated"
	}
	stored, err = model.ReadProductionTelemetry(now.Unix(), now.Unix())
	if err != nil || len(stored) != 1 || stored[0].Payload != original {
		t.Fatal("projection changed sealed evidence")
	}
}

func TestProductionExportRejectsInconsistentRequestModes(t *testing.T) {
	now := time.Now().Truncate(time.Minute)
	at := now.Add(-time.Minute).Unix()
	b := metric.ProductionMinute{Minute: at, Complete: true, Entries: []metric.ProductionEntry{{Counts: metric.ProductionCounts{N: 3, S: 3}, Health: &metric.ProductionHealth{N: 3, RequestModes: &metric.ProductionRequestModes{Schema: 1, Nonstream: 2}}}}}
	if _, err := buildProductionBucket(at, b, true, now); err == nil || !strings.Contains(err.Error(), "request modes") {
		t.Fatalf("invalid mode evidence exported: %v", err)
	}
	b.Entries[0].Health.RequestModes = nil
	if _, err := buildProductionBucket(at, b, true, now); err != nil {
		t.Fatalf("legacy evidence rejected: %v", err)
	}
}

func TestProductionMixedContentEvidenceSurvivesProjection(t *testing.T) {
	resourceTestDB(t)
	metric.Reset()
	t.Cleanup(metric.Reset)
	now := time.Now().Truncate(time.Minute)
	metric.StartProduction(now.Add(-time.Minute))
	for i := 0; i < 310; i++ {
		s := metric.BeginRequest(metric.RequestMeta{Model: "mixed", Stream: i >= 300})
		a := s.BeginAttempt(1)
		a.SetRouteMetadata(metric.AttemptMetadata{Generation: "modes"})
		a.MarkSent()
		a.RecordUsage(20, 3)
		result := metric.ResourceSuccess
		if i >= 300 && i < 308 {
			a.RecordFirstContentAt(time.Now())
		} else if i == 308 {
			result = metric.ResourceFailure
		} else if i == 309 {
			a.MarkContentTimingUnknown()
		}
		a.RecordResourceResult(result)
		s.EndAttempt(a, metric.AttemptUncertain, 200)
		s.EndRequest(200)
	}
	if err := StageProductionTelemetry(); err != nil {
		t.Fatal(err)
	}
	if err := FlushProductionTelemetry(now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	for _, cap := range []int{2000, 20000} {
		buckets, err := ProductionMetricBucketsScopeContext(context.Background(), now.Unix(), now.Unix(), now.Add(time.Minute), cap)
		if err != nil {
			t.Fatal(err)
		}
		rows := buckets[0]["models"].([]map[string]any)
		var parts []struct {
			Health *metric.ProductionHealth `json:"health"`
			Counts metric.ProductionCounts  `json:"production"`
		}
		if err := json.Unmarshal([]byte(rows[0]["speed_evidence_json"].(string)), &parts); err != nil {
			t.Fatal(err)
		}
		h := parts[0].Health
		want := metric.ProductionRequestModes{Schema: 1, Nonstream: 300, Stream: 10, FirstToken: 8, FirstTokenMissing: 1, TimingUnknown: 1}
		if parts[0].Counts != (metric.ProductionCounts{N: 310, S: 309, F: 1}) || h == nil || h.RequestModes == nil || *h.RequestModes != want || h.TimingUnknown != 1 || h.TTFTCount != 8 || h.HTTP5xx != 0 {
			t.Fatalf("mixed evidence changed on export: %+v", parts)
		}
	}
}
