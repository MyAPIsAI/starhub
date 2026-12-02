package model

import (
	"errors"
	"testing"
	"time"
)

func TestRoutingFleetRequiresExpectedFreshAlignedMembers(t *testing.T) {
	newTestDB(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Second)
	s := testRouteSnapshot(now)
	if err := ApplyRoutingSnapshot(s, now); err != nil {
		t.Fatal(err)
	}
	p := RoutingFleetPolicy{Expected: []string{"a", "b"}, HeartbeatSeconds: 30, LoadLagSeconds: 10}
	if _, err := SaveRoutingFleetPolicy(ctx, p, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveRoutingFleetPolicy(ctx, p, 0); !errors.Is(err, ErrRoutingFleetConflict) {
		t.Fatalf("stale write: %v", err)
	}
	for _, id := range p.Expected {
		if err := DB.Create(&RoutingInstanceHeartbeat{ID: id, Version: s.SnapshotVersion, Checksum: s.Checksum, LastSeen: now, LoadedAt: now}).Error; err != nil {
			t.Fatal(err)
		}
	}
	read := func() *RoutingFleetObservation {
		t.Helper()
		f, err := ReadRoutingFleet(ctx, now)
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	if !read().Complete {
		t.Fatal("aligned fleet not complete")
	}
	DB.Model(&RoutingInstanceHeartbeat{}).Where("id = ?", "b").Update("last_seen", now.Add(-time.Minute))
	if read().Complete {
		t.Fatal("stale member accepted")
	}
	DB.Model(&RoutingInstanceHeartbeat{}).Where("id = ?", "b").Updates(map[string]any{"last_seen": now, "checksum": "wrong"})
	if read().Complete {
		t.Fatal("checksum mismatch accepted")
	}
	DB.Model(&RoutingInstanceHeartbeat{}).Where("id = ?", "b").Updates(map[string]any{"checksum": s.Checksum, "loaded_at": now.Add(11 * time.Second)})
	f, err := ReadRoutingFleet(ctx, now.Add(12*time.Second))
	if err != nil || f.Complete || f.Members[1].State != "load_late" {
		t.Fatalf("load lag ignored: %+v %v", f, err)
	}
	DB.Model(&RoutingInstanceHeartbeat{}).Where("id = ?", "b").Update("loaded_at", now)
	DB.Create(&RoutingInstanceHeartbeat{ID: "unexpected", LastSeen: now})
	if read().Complete {
		t.Fatal("unregistered active member accepted")
	}
}
