package model

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

func TestPublicationPreservesAllMergedSourcesAndFrozenSnapshot(t *testing.T) {
	ch, _, bindings := publicationFixture(t)
	ctx := context.Background()
	catalog, err := ReadResourceCatalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := *catalog.Snapshot
	snapshot.Sequence++
	snapshot.ID = "inventory-provenance"
	extra := snapshot.Instances[0]
	extra.ID = "second-alpha-resource"
	snapshot.Instances = append(snapshot.Instances, extra)
	catalog, err = SaveResourceSnapshot(ctx, catalog.Revision, snapshot)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err = SaveResourcePlacement(ctx, catalog.Revision, extra.ID, ResourcePlacement{ModelID: &extra.CanonicalModel, GroupIDs: []string{"default"}, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	plan, ack := publishReviewedFixture(t, bindings)
	var sources []ResourcePublicationSource
	for _, route := range plan.ProposedRoutes {
		if route.Model == "alpha" {
			sources = route.Sources
		}
	}
	if len(sources) != 2 || sources[0].SnapshotID != snapshot.ID || sources[0].Sequence != "2" || sources[1].ResourceID != extra.ID {
		t.Fatalf("merged sources: %+v", sources)
	}
	policy, managed, err := ReadResourceGatewayPolicy(ctx, ch.ID, "default", "alpha")
	if err != nil || !managed || policy == nil {
		t.Fatalf("policy %v %v", managed, err)
	}
	origin := policy.Origin()
	if origin.PublicationID == 0 || len(origin.Sources) != 2 {
		t.Fatalf("origin %+v", origin)
	}
	var receipt ResourceGatewayPublication
	if err := DB.First(&receipt, "id = ?", origin.PublicationID).Error; err != nil {
		t.Fatal(err)
	}
	var reviewed []ResourcePublicationRoute
	if json.Unmarshal([]byte(receipt.Routes), &reviewed) != nil || ack.PublicationID == "" {
		t.Fatal("immutable receipt lost sources")
	}
	copy := policy.Origin()
	copy.Sources[0].SnapshotID = "mutated"
	if policy.Origin().Sources[0].SnapshotID != snapshot.ID {
		t.Fatal("caller mutated the policy snapshot")
	}
	snapshot.Sequence++
	snapshot.ID = "later-snapshot"
	catalog, err = SaveResourceSnapshot(ctx, catalog.Revision+1, snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if origin.Sources[0].SnapshotID != "inventory-provenance" {
		t.Fatal("new snapshot rewrote an admitted origin")
	}
	placement := catalog.Placements[extra.ID]
	placement.Enabled = false
	if _, err := SaveResourcePlacement(ctx, catalog.Revision, extra.ID, placement); err != nil {
		t.Fatal(err)
	}
	if _, err := GetSatisfiedChannel("default", "alpha"); !errors.Is(err, ErrNoChannel) {
		t.Fatalf("merged route with revoked dependency remained eligible: %v", err)
	}
	if _, err := GetSatisfiedChannel("vip", "beta"); err != nil {
		t.Fatalf("unrelated route lost eligibility: %v", err)
	}
}
