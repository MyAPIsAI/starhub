package model

import (
	"encoding/json"
	"testing"
	"time"
)

func TestRoutingTierReceiptsFollowExistingSnapshotReceiverAtomically(t *testing.T) {
	newTestDB(t)
	now := time.Now().UTC().Truncate(time.Second)
	s := testRouteSnapshot(now)
	if err := ApplyRoutingSnapshot(s, now); err != nil {
		t.Fatal(err)
	}
	rows, err := ReadRoutingTierComparisons(t.Context(), now)
	if err != nil || len(rows) != 1 || rows[0].Source != "received_snapshot" || rows[0].State != "aligned" || rows[0].PreviousTier != nil {
		t.Fatalf("initial receipt: %+v %v", rows, err)
	}
	s.SnapshotVersion = "next"
	s.PublishedAt = now.Add(time.Second)
	var item map[string]any
	json.Unmarshal(s.Items[0], &item)
	item["price_tier"] = 11
	item["resource_id"] = "1:2:t11"
	s.Items[0], _ = json.Marshal(item)
	s.Checksum = s.PolicyChecksum()
	if err := ApplyRoutingSnapshot(s, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	rows, err = ReadRoutingTierComparisons(t.Context(), now.Add(time.Second))
	if err != nil || len(rows) != 1 || *rows[0].LoadedTier != 11 || rows[0].PreviousTier != nil {
		t.Fatalf("tier transition lost: %+v %v", rows, err)
	}
	s.SnapshotVersion = "unchanged-tier"
	s.PublishedAt = now.Add(2 * time.Second)
	s.Checksum = s.PolicyChecksum()
	if err := ApplyRoutingSnapshot(s, now.Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	rows, err = ReadRoutingTierComparisons(t.Context(), now.Add(2*time.Second))
	if err != nil || len(rows) != 1 || rows[0].PreviousTier == nil || *rows[0].PreviousTier != 11 {
		t.Fatalf("same-resource baseline lost: %+v %v", rows, err)
	}
	if err := DB.Exec(`CREATE TRIGGER reject_tier_projection BEFORE UPDATE ON routing_tier_receipts BEGIN SELECT RAISE(ABORT,'synthetic tier failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	s.SnapshotVersion = "must-rollback"
	s.PublishedAt = now.Add(3 * time.Second)
	s.Checksum = s.PolicyChecksum()
	if err := ApplyRoutingSnapshot(s, now.Add(2*time.Second)); err == nil {
		t.Fatal("projection failure accepted snapshot")
	}
	var stored RoutingSnapshotRecord
	DB.First(&stored, 1)
	if stored.Version != "unchanged-tier" {
		t.Fatal("failed projection changed durable snapshot")
	}
}
