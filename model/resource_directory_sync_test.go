package model

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

func directoryPush(snapshot ResourceSnapshot) ResourceDirectoryPush {
	push := ResourceDirectoryPush{Schema: ResourceDirectorySchema, Source: snapshot.Source, Snapshot: snapshot}
	push.Checksum = push.ContentChecksum()
	return push
}

func TestResourceDirectoryAtomicIdempotencyAndAuthorization(t *testing.T) {
	newTestDB(t)
	ctx, now := context.Background(), time.Now().UTC()
	push := directoryPush(resourceFixture())
	var wg sync.WaitGroup
	errorsFound := make(chan error, 2)
	for range 2 {
		wg.Add(1)
		go func() { defer wg.Done(); _, _, err := ApplyResourceDirectory(ctx, push, now); errorsFound <- err }()
	}
	wg.Wait()
	close(errorsFound)
	for err := range errorsFound {
		if err != nil {
			t.Fatal(err)
		}
	}
	catalog, err := ReadResourceCatalog(ctx)
	if err != nil || catalog.Revision != 1 || catalog.Placements["resource-1"].Enabled {
		t.Fatalf("replay mutated or authorized inventory: %+v %v", catalog, err)
	}
	catalog, err = SaveResourcePlacement(ctx, catalog.Revision, "resource-1", resourcePlacementFixture())
	if err != nil {
		t.Fatal(err)
	}
	receipt, duplicate, err := ApplyResourceDirectory(ctx, push, now.Add(time.Hour))
	if err != nil || !duplicate || !receipt.ReceivedAt.Equal(now) || receipt.ResourceRevision != 1 {
		t.Fatalf("lost immutable receipt: %+v %v %v", receipt, duplicate, err)
	}
	catalog, _ = ReadResourceCatalog(ctx)
	if catalog.Revision != 2 || !catalog.Placements["resource-1"].Enabled {
		t.Fatal("duplicate reset placement")
	}
	next := push.Snapshot
	next.ID, next.Sequence, next.PublishedAt = "inventory-2", 2, now.Format(time.RFC3339Nano)
	added := next.Instances[0]
	added.ID = "new-resource"
	next.Instances = append(next.Instances, added)
	if _, _, err := ApplyResourceDirectory(ctx, directoryPush(next), now); err != nil {
		t.Fatal(err)
	}
	catalog, _ = ReadResourceCatalog(ctx)
	if !catalog.Placements["resource-1"].Enabled || catalog.Placements["new-resource"].Enabled {
		t.Fatal("new directory expanded or erased placements")
	}
	if _, _, err := ApplyResourceDirectory(ctx, push, now); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("old version accepted", err)
	}
	conflict := next
	conflict.Instances = append([]ResourceInstance{}, next.Instances...)
	conflict.Instances[0].UpstreamModel = "changed"
	if _, _, err := ApplyResourceDirectory(ctx, directoryPush(conflict), now); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("conflicting content accepted", err)
	}
	other := next
	other.Source = "another-origin"
	other.ID = "inventory-3"
	other.Sequence = 3
	other.PublishedAt = now.Add(time.Second).Format(time.RFC3339Nano)
	if _, _, err := ApplyResourceDirectory(ctx, directoryPush(other), now); !errors.Is(err, ErrResourceConflict) {
		t.Fatal("source ownership changed", err)
	}
	if err := DB.Exec("CREATE TRIGGER reject_directory_receipt BEFORE UPDATE OF sync_receipt ON resource_catalog_records BEGIN SELECT RAISE(ABORT, 'injected receipt failure'); END").Error; err != nil {
		t.Fatal(err)
	}
	conflict.ID, conflict.Sequence, conflict.PublishedAt = "inventory-3", 3, now.Add(time.Second).Format(time.RFC3339Nano)
	if _, _, err := ApplyResourceDirectory(ctx, directoryPush(conflict), now); err == nil {
		t.Fatal("failed receipt committed inventory")
	}
	after, _ := ReadResourceCatalog(ctx)
	if after.Revision != catalog.Revision || after.Snapshot.ID != catalog.Snapshot.ID || !after.Placements["resource-1"].Enabled {
		t.Fatal("receipt failure did not roll back directory and authorization")
	}
}

func TestResourceDirectoryIdentityChangeRevokesPublishedRoutes(t *testing.T) {
	ch, _, bindings := publicationFixture(t)
	publishReviewedFixture(t, bindings)
	catalog, err := ReadResourceCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	next := *catalog.Snapshot
	next.Sequence++
	next.ID = "automatic-next"
	next.PublishedAt = time.Now().UTC().Format(time.RFC3339Nano)
	next.Instances[0].UpstreamModel = "replacement"
	if _, _, err := ApplyResourceDirectory(context.Background(), directoryPush(next), time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := GetSatisfiedChannelPreferred("default", "alpha", nil, ch.ID); !errors.Is(err, ErrNoChannel) {
		t.Fatalf("changed resource remained eligible: %v", err)
	}
	if _, err := GetSatisfiedChannelPreferred("vip", "beta", nil, ch.ID); err != nil {
		t.Fatalf("unrelated resource was revoked: %v", err)
	}
	after, _ := ReadResourceCatalog(context.Background())
	if after.Placements[next.Instances[0].ID].Enabled {
		t.Fatal("changed resource retained authorization")
	}
}

func TestResourceDirectorySourceAdoptionRevokesPriorAuthorization(t *testing.T) {
	ch, _, bindings := publicationFixture(t)
	publishReviewedFixture(t, bindings)
	catalog, err := ReadResourceCatalog(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	next := *catalog.Snapshot
	next.Sequence++
	next.ID = "automatic-new-source"
	next.Source = "new-automatic-source"
	next.PublishedAt = time.Now().UTC().Format(time.RFC3339Nano)
	if _, _, err := ApplyResourceDirectory(context.Background(), directoryPush(next), time.Now()); err != nil {
		t.Fatal(err)
	}
	assertGatewayPairs(t, ch.ID, false)
	after, _ := ReadResourceCatalog(context.Background())
	for _, placement := range after.Placements {
		if placement.Enabled {
			t.Fatal("source adoption inherited placement authorization")
		}
	}
}
