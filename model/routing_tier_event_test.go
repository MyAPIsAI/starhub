package model

import (
	"testing"
	"time"
)

func TestRoutingTierEventsIdempotencyVersionsAndMismatch(t *testing.T) {
	newTestDB(t)
	now := time.Now().UTC().Truncate(time.Second)
	s := testRouteSnapshot(now)
	if err := ApplyRoutingSnapshot(s, now); err != nil {
		t.Fatal(err)
	}
	e := RoutingTierEvent{ID: "event-a", ResourceID: "1:2:t10", SnapshotVersion: s.SnapshotVersion, Checksum: s.Checksum, PriceTier: 11, ObservedAt: now.Unix()}
	if err := RecordRoutingTierEvent(t.Context(), e, now); err != nil {
		t.Fatal(err)
	}
	if err := RecordRoutingTierEvent(t.Context(), e, now); err != nil {
		t.Fatal(err)
	}
	rows, err := ReadRoutingTierComparisons(t.Context(), now)
	if err != nil || len(rows) != 1 || rows[0].State != "mismatch" || *rows[0].LoadedTier != 10 {
		t.Fatalf("comparison: %+v %v", rows, err)
	}
	e.PriceTier = 10
	if err := RecordRoutingTierEvent(t.Context(), e, now); err == nil {
		t.Fatal("conflicting duplicate accepted")
	}
	e.ID = "event-b"
	e.ObservedAt++
	if err := RecordRoutingTierEvent(t.Context(), e, now); err != nil {
		t.Fatal(err)
	}
	rows, _ = ReadRoutingTierComparisons(t.Context(), now)
	if rows[0].State != "aligned" || *rows[0].PreviousTier != 11 {
		t.Fatalf("missing actual transition: %+v", rows)
	}
	e.ID = "event-c"
	e.SnapshotVersion = "other"
	e.ObservedAt++
	RecordRoutingTierEvent(t.Context(), e, now)
	rows, _ = ReadRoutingTierComparisons(t.Context(), now)
	if rows[0].State != "different_snapshot" {
		t.Fatal("mixed-version event treated as proof")
	}
}
