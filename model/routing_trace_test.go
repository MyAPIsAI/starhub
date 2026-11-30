package model

import (
	"testing"
	"time"
)

func TestRoutingTraceKeepsSelectedSnapshotAcrossConcurrentPublication(t *testing.T) {
	_, snapshot := scoredFixture(t, 1)
	ch, err := GetSatisfiedChannel("default", "test-model")
	if err != nil {
		t.Fatal(err)
	}
	if ch.RuntimeRoute == nil || ch.RuntimeRoute.SnapshotVersion != snapshot.SnapshotVersion {
		t.Fatal("selection did not capture its snapshot")
	}
	next := snapshot
	next.SnapshotVersion = "newer-snapshot"
	next.PublishedAt = snapshot.PublishedAt.Add(time.Second)
	next.Checksum = next.PolicyChecksum()
	if err := ApplyRoutingSnapshot(next, time.Now()); err != nil {
		t.Fatal(err)
	}
	trace := CaptureRoutingTrace(ch, "test-model", "default", "attempt-fixture")
	if trace.SnapshotVersion != snapshot.SnapshotVersion || trace.SnapshotChecksum != snapshot.Checksum || trace.ResourceID == "" || trace.Selection != "scored_instance" {
		t.Fatalf("trace used a later snapshot: %+v", trace)
	}
	ch.RuntimeRoute.OrdinaryFallback = true
	trace = CaptureRoutingTrace(ch, "test-model", "default", "attempt-fixture")
	if trace.ResourceID != "" || trace.ProtectionResourceID == "" {
		t.Fatal("protection reference was presented as a selected instance")
	}
}
