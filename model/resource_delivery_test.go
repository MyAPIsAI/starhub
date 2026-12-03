package model

import (
	"strings"
	"testing"
	"time"
)

func TestRoutingFailureDeliveryStatusAndIndexedHead(t *testing.T) {
	newTestDB(t)
	t.Setenv("RESOURCE_CATALOG_NOTIFY_URL", "http://resource.invalid")
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "1")
	now := time.Now()
	rows := []ResourceEventOutbox{
		{ID: "head", StreamStartedAt: 1, StreamSequence: 1, CreatedAt: now.Unix() - 601, Attempts: 3, LastError: "resource platform returned HTTP 503", NextAttemptAt: now.Unix() + 60},
		{ID: "later", StreamStartedAt: 2, StreamSequence: 1, CreatedAt: now.Unix() - 60},
		{ID: "delivered", StreamStartedAt: 1, StreamSequence: 2, CreatedAt: now.Unix() - 600, DeliveredAt: now.Unix() - 50},
		{ID: "other-protocol", CreatedAt: now.Unix() - 10000, Attempts: 4, LastError: "not a stream"},
	}
	if err := DB.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	s, err := ReadRoutingFailureDelivery(t.Context(), now)
	if err != nil || s.State != "degraded" || s.Pending != 2 || s.Failed != 1 || s.OldestPendingAgeSeconds != 601 || s.HeadAttempts != 3 || s.LastDeliveredAt != now.Unix()-50 || s.NextAttemptAt != now.Unix()+60 {
		t.Fatal(s, err)
	}
	var plan []struct{ Detail string }
	if err := DB.Raw("EXPLAIN QUERY PLAN SELECT id,next_attempt_at FROM resource_event_outboxes WHERE delivered_at=0 AND stream_sequence>0 ORDER BY stream_started_at,stream_sequence,id LIMIT 1").Scan(&plan).Error; err != nil {
		t.Fatal(err)
	}
	found := false
	for _, row := range plan {
		if strings.Contains(row.Detail, "TEMP B-TREE") {
			t.Fatal("head query sorted backlog", plan)
		}
		found = found || strings.Contains(row.Detail, "idx_resource_outbox_pending_stream")
	}
	if !found {
		t.Fatal("head query did not use queue index", plan)
	}
	t.Setenv("ROUTING_HARD_FAILURE_STREAM_ENABLED", "0")
	paused, err := ReadRoutingFailureDelivery(t.Context(), now)
	if err != nil || paused.Enabled || paused.State != "paused" || paused.Pending != 2 {
		t.Fatal(paused, err)
	}
}
