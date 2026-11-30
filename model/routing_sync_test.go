package model

import (
	"context"
	"testing"
	"time"
)

func TestRoutingReloadSeparatesReceiptAndProcessState(t *testing.T) {
	newTestDB(t)
	ctx, now := context.Background(), time.Now().UTC().Truncate(time.Second)
	snapshot := testRouteSnapshot(now)
	if err := ApplyRoutingSnapshot(snapshot, now); err != nil {
		t.Fatal(err)
	}
	ResetRoutingSnapshot()
	status, err := RoutingSynchronizationStatus(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	if status["received"] == nil || status["serving_process"].(map[string]any)["snapshot_version"] != "" || status["fleet_complete"] != false {
		t.Fatalf("premature load acknowledgement: %+v", status)
	}
	if err := ReloadRoutingSnapshot(ctx, now.Add(4*time.Minute)); err == nil {
		t.Fatal("stale durable snapshot opened the restart gate")
	}
	if _, _, ready := RoutingSnapshotStatus(); ready {
		t.Fatal("restart bypassed fresh synchronization")
	}
	if err := ReloadRoutingSnapshot(ctx, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	loaded := RoutingPolicyInstanceStatus(now)["loaded_at"]
	if err := ReloadRoutingSnapshot(ctx, now.Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	if RoutingPolicyInstanceStatus(now)["loaded_at"] != loaded {
		t.Fatal("unchanged reload refreshed load time")
	}
	if err := RecordRoutingHeartbeat(ctx, now); err != nil {
		t.Fatal(err)
	}
	status, err = RoutingSynchronizationStatus(ctx, now)
	if err != nil || len(status["instances"].([]RoutingInstanceHeartbeat)) != 1 {
		t.Fatalf("missing load heartbeat: %+v %v", status, err)
	}
	if err := DB.Model(&RoutingSnapshotRecord{}).Where("id = 1").Update("payload", "{}").Error; err != nil {
		t.Fatal(err)
	}
	if err := ReloadRoutingSnapshot(ctx, now); err == nil {
		t.Fatal("accepted corrupt durable snapshot")
	}
	active := RoutingPolicyInstanceStatus(now)
	if active["snapshot_version"] != snapshot.SnapshotVersion || active["last_error"] == "" {
		t.Fatalf("lost last valid routing state: %+v", active)
	}
	if err := RecordRoutingHeartbeat(ctx, now); err != nil {
		t.Fatal(err)
	}
	var heartbeat RoutingInstanceHeartbeat
	if err := DB.First(&heartbeat).Error; err != nil || heartbeat.LastError == "" {
		t.Fatalf("lost reload error: %+v %v", heartbeat, err)
	}
	status, err = RoutingSynchronizationStatus(ctx, now.Add(time.Minute))
	if err != nil || len(status["instances"].([]RoutingInstanceHeartbeat)) != 0 {
		t.Fatal("stale heartbeat presented as active")
	}
}
