package model

import (
	"testing"
)

func TestAuditFieldDifferencesRequireConfirmedRevisionAndPreserveNulls(t *testing.T) {
	newTestDB(t)
	profile := &RegionProfile{ID: "audit", Name: "Before", Enabled: true}
	if err := SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	before, err := ReadAuditSnapshot(t.Context(), "region", profile.ID)
	if err != nil {
		t.Fatal(err)
	}
	profile.Name = "After"
	if err := SaveRegionProfileByActor(profile, 0, 1); err != nil {
		t.Fatal(err)
	}
	after, err := ReadAuditSnapshot(t.Context(), "region", profile.ID)
	if err != nil {
		t.Fatal(err)
	}
	changes := DiffAuditSnapshots(before, after, 0)
	if len(changes) != 1 || changes[0].Field != "name" || *changes[0].Before != `"Before"` || *changes[0].After != `"After"` {
		t.Fatalf("incorrect confirmed changes: %+v", changes)
	}
	profile.Name = "Concurrent"
	if err := SaveRegionProfileByActor(profile, 1, 2); err != nil {
		t.Fatal(err)
	}
	after, err = ReadAuditSnapshot(t.Context(), "region", profile.ID)
	if err != nil || len(DiffAuditSnapshots(before, after, 0)) != 0 {
		t.Fatal("attributed another writer's revision")
	}
	if err := InsertAuditLog(&AuditLog{Username: "operator", Changes: changes}); err != nil {
		t.Fatal(err)
	}
	rows, _, err := ListAuditLogs(1, 20)
	if err != nil || len(rows) != 1 || len(rows[0].Changes) != 1 || rows[0].ActorRole != nil {
		t.Fatalf("audit serialization or historical role failed: %+v %v", rows, err)
	}
}
